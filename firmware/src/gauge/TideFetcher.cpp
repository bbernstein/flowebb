#include "TideFetcher.h"

#include <Arduino.h>

#include <utility>

#include "TideClient.h"

namespace {

// Secure requests need a deep stack; loop() has the same for the station list.
const uint32_t STACK_BYTES = 16 * 1024;
const UBaseType_t PRIORITY = 1;
const BaseType_t CORE = 0;  // loop() runs on core 1

// Belongs to one task at a time: whoever took the pointer from a queue.
struct Job {
    enum class Kind { Tides, Check } kind;
    // For Tides.
    Station station;
    int64_t now;
    TideFetcher::Result result;
    // For Check.
    TideFetcher::CheckResult check;
};

QueueHandle_t requests = nullptr;  // Job*, to the task
QueueHandle_t finished = nullptr;  // Job*, back to loop()
// Only loop() uses these two.
bool waiting = false;  // a job is out
Job::Kind waitingFor;  // its kind

void run(void*) {
    for (;;) {
        Job* job;
        if (xQueueReceive(requests, &job, portMAX_DELAY) != pdTRUE) continue;
        if (job->kind == Job::Kind::Check) {
            job->check.code = TideClient::fetchDeviceSettings(job->check.key, job->check.answer);
        } else {
            TideFetcher::Result& r = job->result;
            r.result = TideClient::fetchWeek(job->station, r.week, job->now, r.data);
        }
        // Never waits: there is one job at most, so the queue is empty.
        xQueueSend(finished, &job, portMAX_DELAY);
    }
}

// Takes the job over. False if it can't start; then it is gone.
bool send(Job* job) {
    if (!requests || waiting || xQueueSend(requests, &job, 0) != pdTRUE) {
        delete job;
        return false;
    }
    waiting = true;
    waitingFor = job->kind;
    return true;
}

// The finished job, now the caller's to delete, or null. Leaves one of the other
// kind where it is.
Job* receive(Job::Kind kind) {
    Job* job;
    if (!waiting || waitingFor != kind || xQueueReceive(finished, &job, 0) != pdTRUE) return nullptr;
    waiting = false;
    return job;
}

}  // namespace

namespace TideFetcher {

bool begin() {
    if (requests) return true;
    requests = xQueueCreate(1, sizeof(Job*));
    finished = xQueueCreate(1, sizeof(Job*));
    if (requests && finished &&
        xTaskCreatePinnedToCore(run, "tides", STACK_BYTES, nullptr, PRIORITY, nullptr, CORE) == pdPASS) {
        return true;
    }
    if (requests) vQueueDelete(requests);
    if (finished) vQueueDelete(finished);
    requests = finished = nullptr;
    return false;
}

bool start(const Station& station, int32_t week, int64_t now) {
    return send(new Job{Job::Kind::Tides, station, now, {station.id, week, ParseResult::NoAnswer, TideWeek()}, {}});
}

bool startCheck(const std::string& key) {
    return send(new Job{Job::Kind::Check, Station(), 0, {}, {key, 0, ""}});
}

bool busy() { return waiting; }

bool take(Result& out) {
    Job* job = receive(Job::Kind::Tides);
    if (!job) return false;
    out = std::move(job->result);
    delete job;
    return true;
}

bool takeCheck(CheckResult& out) {
    Job* job = receive(Job::Kind::Check);
    if (!job) return false;
    out = std::move(job->check);
    delete job;
    return true;
}

}  // namespace TideFetcher
