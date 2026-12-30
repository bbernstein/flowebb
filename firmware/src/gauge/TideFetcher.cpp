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
    Station station;
    int64_t now;
    TideFetcher::Result result;
};

QueueHandle_t requests = nullptr;  // Job*, to the task
QueueHandle_t finished = nullptr;  // Job*, back to loop()
bool waiting = false;              // a job is out; only loop() uses this

void run(void*) {
    for (;;) {
        Job* job;
        if (xQueueReceive(requests, &job, portMAX_DELAY) != pdTRUE) continue;
        TideFetcher::Result& r = job->result;
        r.result = TideClient::fetchWeek(job->station, r.week, job->now, r.data);
        // Never waits: there is one job at most, so the queue is empty.
        xQueueSend(finished, &job, portMAX_DELAY);
    }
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
    if (!requests || waiting) return false;
    Job* job = new Job{station, now, {station.id, week, ParseResult::NoAnswer, TideWeek()}};
    if (xQueueSend(requests, &job, 0) != pdTRUE) {
        delete job;
        return false;
    }
    waiting = true;
    return true;
}

bool busy() { return waiting; }

bool take(Result& out) {
    Job* job;
    if (!waiting || xQueueReceive(finished, &job, 0) != pdTRUE) return false;
    out = std::move(job->result);
    delete job;
    waiting = false;
    return true;
}

}  // namespace TideFetcher
