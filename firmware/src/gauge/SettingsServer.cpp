#include "SettingsServer.h"

#include <Arduino.h>
#include <WebServer.h>

#include <vector>

#include "TideClient.h"
#include "core/HttpRequest.h"
#include "screens/Screen.h"

extern const char PAGE_HTML[] asm("_binary_src_gauge_web_page_html_start");
extern const char SEARCH_MJS[] asm("_binary_src_gauge_web_search_mjs_start");

namespace {

const char* JSON_TYPE = "application/json";
// Browsers open spare connections and send nothing on them. They block the
// others for this long, because the server takes one at a time.
const uint32_t REQUEST_MS = 2000;
const uint32_t REFUSED_MS = 1000;
const uint32_t FORGET_DELAY_MS = 1000;
// In total, so that a phone reading slowly can't hold loop() for minutes. The
// page gives up after the same time.
const uint32_t STATIONS_MS = 60000;

// The core WebServer, with its routing and answers but our own reading of
// requests (see HttpRequest.h). The library stores the body before a handler
// runs, so a handler would be too late to refuse a huge one.
class LimitedServer : public WebServer {
    HttpRequestReader reader;
    bool busy = false;
    bool refused = false;
    uint32_t since = 0;

    void drop() {
        _currentClient = WiFiClient();
        reader = HttpRequestReader();
        busy = refused = false;
    }

    void answer() {
        const HttpRequest& req = reader.request();
        _currentMethod = req.method == "GET" ? HTTP_GET : req.method == "POST" ? HTTP_POST : HTTP_ANY;
        _currentUri = req.path.c_str();
        _currentHandler = _firstHandler;
        while (_currentHandler && !_currentHandler->canHandle(_currentMethod, _currentUri))
            _currentHandler = _currentHandler->next();
        prepare();
        _handleRequest();
    }

    void prepare() {
        _currentVersion = 1;  // HTTP/1.1, the only one the reader accepts
        _chunked = false;
        _contentLength = CONTENT_LENGTH_NOT_SET;
        _currentClient.setTimeout(HTTP_MAX_SEND_WAIT / 1000);
    }

public:
    LimitedServer() : WebServer(80) {}

    const HttpRequest& request() const { return reader.request(); }

    void handleClient() override {
        if (!busy) {
            _currentClient = _server.available();
            if (_currentClient.fd() < 0) return;
            busy = true;
            since = millis();
        }
        if (refused) {
            // Closing with unread data resets the connection, and the phone may
            // then never see the answer. So drop what still arrives for a moment.
            for (int i = 0; i < 8 && _currentClient.available() > 0; i++) _currentClient.flush();
            if (!_currentClient.connected() || millis() - since >= REFUSED_MS) drop();
            return;
        }

        while (reader.state() == HttpRequestReader::State::Reading && _currentClient.available() > 0) {
            const int c = _currentClient.read();
            if (c < 0) break;
            reader.add((char)c);
        }
        switch (reader.state()) {
            case HttpRequestReader::State::Done:
                answer();
                drop();
                break;
            case HttpRequestReader::State::Reading:
                if (!_currentClient.connected() || millis() - since >= REQUEST_MS) drop();
                break;
            case HttpRequestReader::State::Bad:
            case HttpRequestReader::State::TooLarge: {
                const bool big = reader.state() == HttpRequestReader::State::TooLarge;
                prepare();
                send(big ? 413 : 400, JSON_TYPE, errorReply(big ? "Request is too large" : "Bad request").c_str());
                refused = true;
                since = millis();
                break;
            }
        }
    }

    // One block of a chunked answer. The library's sendContent() doesn't say
    // whether the phone got it.
    bool sendBlock(const uint8_t* data, size_t len) {
        char size[12];
        const size_t n = snprintf(size, sizeof(size), "%x\r\n", (unsigned)len);
        return _currentClient.write((const uint8_t*)size, n) == n && _currentClient.write(data, len) == len &&
               _currentClient.write((const uint8_t*)"\r\n", 2) == 2;
    }

    // Ends a chunked answer without its final chunk, so the phone sees that it
    // is broken instead of taking a short list for the whole one.
    void cutOff() {
        _chunked = false;
        _currentClient.stop();
    }
};

LimitedServer server;
SettingsServer::Hooks hooks;
bool running = false;
bool forgetting = false;
uint32_t forgetAskedAt = 0;

void sendError(int code, const std::string& reason) { server.send(code, JSON_TYPE, errorReply(reason).c_str()); }

// An ordinary page from another site can't add this header, because the device
// never allows it. It does not stop DNS rebinding: a page whose own name is made
// to point at the device counts as the same site and can send the header.
bool refuseOtherSites() {
    if (server.request().fromPage) return false;
    sendError(403, "Use the settings page");
    return true;
}

void sendSettings() {
    const std::vector<ScreenInfo> screens = screenInfos();
    const std::string json = settingsReply(hooks.current(), screens.data(), (int)screens.size(), hooks.tideStatus());
    server.send(200, JSON_TYPE, json.c_str());
}

void saveSettings() {
    if (refuseOtherSites()) return;
    const std::vector<ScreenInfo> screens = screenInfos();
    const std::string& body = server.request().body;
    GaugeSettings next;
    const std::string problem = parseSettings(body.data(), body.size(), screens.data(), (int)screens.size(), next);
    if (!problem.empty()) return sendError(400, problem);
    if (!hooks.apply(next)) return sendError(500, "Could not save");
    sendSettings();
}

void sendStations() {
    bool started = false;
    const uint32_t startedAt = millis();
    const bool whole = TideClient::streamStations(
        [startedAt](const uint8_t* data, size_t len) {
            return millis() - startedAt < STATIONS_MS && server.sendBlock(data, len);
        },
        [&started]() {
            started = true;
            server.setContentLength(CONTENT_LENGTH_UNKNOWN);  // chunked
            server.send(200, JSON_TYPE, "");
        });
    if (whole) return;  // the library then sends the final chunk
    if (started) {
        server.cutOff();
    } else {
        sendError(502, "Could not get the station list");
    }
}

void forgetWifi() {
    if (refuseOtherSites()) return;
    server.send(200, JSON_TYPE, "{}");
    forgetting = true;
    forgetAskedAt = millis();
}

// The answer never holds the link, because this page isn't encrypted. Only the
// gauge's own screen shows it.
void makeNewLink() {
    if (refuseOtherSites()) return;
    if (!hooks.newLink()) return sendError(500, "Could not save");
    server.send(200, JSON_TYPE, "{}");
}

}  // namespace

namespace SettingsServer {

void begin(Hooks h) {
    hooks = h;
    server.on("/", HTTP_GET, []() {
        server.sendHeader("X-Frame-Options", "DENY");
        server.send_P(200, "text/html; charset=utf-8", PAGE_HTML);
        hooks.pageSent();
    });
    server.on("/search.mjs", HTTP_GET, []() { server.send_P(200, "text/javascript", SEARCH_MJS); });
    server.on("/api/settings", HTTP_GET, sendSettings);
    server.on("/api/settings", HTTP_POST, saveSettings);
    server.on("/api/stations", HTTP_GET, sendStations);
    server.on("/api/wifi/forget", HTTP_POST, forgetWifi);
    server.on("/api/link/new", HTTP_POST, makeNewLink);
    // The library's own 404 repeats the address back as HTML.
    server.onNotFound([]() { sendError(404, "Not found"); });
    server.begin();
    running = true;
}

void loop() {
    if (!running) return;
    server.handleClient();
    // After a pause, so the phone gets its answer first.
    if (forgetting && millis() - forgetAskedAt >= FORGET_DELAY_MS) hooks.forget();
}

}  // namespace SettingsServer
