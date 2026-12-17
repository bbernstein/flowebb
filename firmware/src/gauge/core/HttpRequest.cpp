#include "HttpRequest.h"

namespace {

// `lower` must already be in lower case.
bool sameName(const std::string& name, const char* lower) {
    size_t i = 0;
    for (; i < name.size() && lower[i]; i++) {
        char c = name[i];
        if (c >= 'A' && c <= 'Z') c = (char)(c - 'A' + 'a');
        if (c != lower[i]) return false;
    }
    return i == name.size() && !lower[i];
}

}  // namespace

HttpRequestReader::State HttpRequestReader::add(char c) {
    if (current != State::Reading) return current;
    if (inBody) {
        req.body += c;
        if (req.body.size() == bodySize) current = State::Done;
        return current;
    }
    if (++headSize > HTTP_MAX_HEAD) return current = State::TooLarge;
    if (c != '\n') {
        line += c;
        return current;
    }
    if (!line.empty() && line[line.size() - 1] == '\r') line.resize(line.size() - 1);
    current = readLine();
    line.clear();
    return current;
}

HttpRequestReader::State HttpRequestReader::readLine() {
    if (req.method.empty()) return readRequestLine();
    if (!line.empty()) return readHeader();
    if (bodySize == 0) return State::Done;
    inBody = true;
    return State::Reading;
}

HttpRequestReader::State HttpRequestReader::readRequestLine() {
    const size_t a = line.find(' ');
    if (a == std::string::npos || a == 0) return State::Bad;
    const size_t b = line.find(' ', a + 1);
    // Every phone speaks 1.1. With 1.0 there are no chunks, so a station list
    // that was cut short would look complete.
    if (b == std::string::npos || line.compare(b + 1, std::string::npos, "HTTP/1.1") != 0) return State::Bad;
    if (line[a + 1] != '/') return State::Bad;
    req.method = line.substr(0, a);
    req.path = line.substr(a + 1, b - a - 1);
    const size_t query = req.path.find('?');
    if (query != std::string::npos) req.path.resize(query);
    return State::Reading;
}

HttpRequestReader::State HttpRequestReader::readHeader() {
    const size_t colon = line.find(':');
    if (colon == std::string::npos || colon == 0) return State::Bad;
    const std::string name = line.substr(0, colon);
    const size_t first = line.find_first_not_of(" \t", colon + 1);
    const std::string value =
        first == std::string::npos ? "" : line.substr(first, line.find_last_not_of(" \t") - first + 1);

    if (sameName(name, "x-flowebb")) {
        req.fromPage = value == "1";
    } else if (sameName(name, "transfer-encoding")) {
        return State::Bad;  // a body of unknown length; browsers don't send these
    } else if (sameName(name, "content-length")) {
        if (hasLength || value.empty()) return State::Bad;
        hasLength = true;
        bool tooLong = false;
        for (char c : value) {
            if (c < '0' || c > '9') return State::Bad;
            // Stops counting once too long, so it can't overflow.
            if (!tooLong) bodySize = bodySize * 10 + (size_t)(c - '0');
            if (bodySize > HTTP_MAX_BODY) tooLong = true;
        }
        if (tooLong) return State::TooLarge;
    }
    return State::Reading;
}
