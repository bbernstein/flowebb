#pragma once
// Reads one HTTP request with fixed limits. The Arduino WebServer's own reader
// keeps every header line and the whole body, however long, before any handler
// can refuse it, so one huge request could use up the device's memory. No
// Arduino includes, so it runs in the native tests.
#include <cstddef>
#include <string>

constexpr size_t HTTP_MAX_HEAD = 4096;  // request line and headers together
constexpr size_t HTTP_MAX_BODY = 2048;  // settings are a few hundred bytes

struct HttpRequest {
    std::string method, path;  // path without the query
    bool fromPage = false;     // sent "X-FlowEbb: 1" (see refuseOtherSites in SettingsServer.cpp)
    std::string body;
};

class HttpRequestReader {
public:
    enum class State { Reading, Done, Bad, TooLarge };

    // Feed one byte at a time until the state leaves Reading; later bytes are
    // ignored. A body that is too long is refused from its Content-Length.
    State add(char c);
    State state() const { return current; }
    const HttpRequest& request() const { return req; }

private:
    State readLine();
    State readRequestLine();
    State readHeader();

    State current = State::Reading;
    HttpRequest req;
    std::string line;
    size_t headSize = 0;
    size_t bodySize = 0;
    bool inBody = false, hasLength = false;
};
