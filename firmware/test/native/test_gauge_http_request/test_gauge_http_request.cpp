#include <unity.h>

#include <string>

#include "gauge/core/HttpRequest.h"

void setUp() {}
void tearDown() {}

typedef HttpRequestReader::State State;

static State feed(HttpRequestReader& r, const std::string& text) {
    for (char c : text) r.add(c);
    return r.state();
}

static State stateFor(const std::string& text) {
    HttpRequestReader r;
    return feed(r, text);
}

static std::string post(const std::string& length, const std::string& body) {
    return "POST /api/settings HTTP/1.1\r\nHost: 10.0.0.5\r\nX-FlowEbb: 1\r\nContent-Length: " + length +
           "\r\n\r\n" + body;
}

void test_reads_a_get() {
    HttpRequestReader r;
    TEST_ASSERT_TRUE(feed(r, "GET /api/settings?x=1 HTTP/1.1\r\nHost: 10.0.0.5\r\n") == State::Reading);
    TEST_ASSERT_TRUE(feed(r, "\r\n") == State::Done);
    TEST_ASSERT_EQUAL_STRING("GET", r.request().method.c_str());
    TEST_ASSERT_EQUAL_STRING("/api/settings", r.request().path.c_str());
    TEST_ASSERT_FALSE(r.request().fromPage);
    TEST_ASSERT_EQUAL(0, (int)r.request().body.size());
}

void test_reads_a_post_up_to_its_length() {
    HttpRequestReader r;
    TEST_ASSERT_TRUE(feed(r, post("5", "{\"a\"")) == State::Reading);
    // Anything after the body is ignored.
    TEST_ASSERT_TRUE(feed(r, "}extra") == State::Done);
    TEST_ASSERT_EQUAL_STRING("POST", r.request().method.c_str());
    TEST_ASSERT_EQUAL_STRING("{\"a\"}", r.request().body.c_str());
    TEST_ASSERT_TRUE(r.request().fromPage);
}

void test_only_the_exact_page_header_counts() {
    const char* lines[] = {"X-FlowEbb: 0", "X-FlowEbb:", "X-FlowEbb: 11", "X-FlowEbb2: 1", "Other: X-FlowEbb: 1"};
    for (const char* line : lines) {
        HttpRequestReader r;
        TEST_ASSERT_TRUE(feed(r, std::string("POST / HTTP/1.1\r\n") + line + "\r\n\r\n") == State::Done);
        TEST_ASSERT_FALSE_MESSAGE(r.request().fromPage, line);
    }
    // Header names ignore case, and the space is optional.
    HttpRequestReader r;
    feed(r, "POST / HTTP/1.1\r\nx-flowebb:1 \r\n\r\n");
    TEST_ASSERT_TRUE(r.request().fromPage);
}

void test_body_limit() {
    const std::string full(HTTP_MAX_BODY, 'x');
    HttpRequestReader r;
    TEST_ASSERT_TRUE(feed(r, post(std::to_string(HTTP_MAX_BODY), full)) == State::Done);
    TEST_ASSERT_EQUAL((int)HTTP_MAX_BODY, (int)r.request().body.size());
    // Refused from the header alone, before any of the body is kept.
    const char* lengths[] = {"2049", "4294967296", "99999999999999999999999999"};
    for (const char* n : lengths) {
        HttpRequestReader big;
        TEST_ASSERT_TRUE_MESSAGE(feed(big, post(n, "")) == State::TooLarge, n);
        TEST_ASSERT_TRUE(feed(big, full) == State::TooLarge);
        TEST_ASSERT_EQUAL(0, (int)big.request().body.size());
    }
    // A form upload gets no special treatment.
    TEST_ASSERT_TRUE(stateFor("POST /x HTTP/1.1\r\nContent-Type: multipart/form-data; boundary=a\r\n"
                              "Content-Length: 5000000\r\n\r\n") == State::TooLarge);
}

void test_head_limit() {
    // One endless line, and endless short ones.
    TEST_ASSERT_TRUE(stateFor("GET /" + std::string(HTTP_MAX_HEAD, 'a')) == State::TooLarge);
    std::string many = "GET / HTTP/1.1\r\n";
    while (many.size() <= HTTP_MAX_HEAD) many += "A: b\r\n";
    TEST_ASSERT_TRUE(stateFor(many) == State::TooLarge);
    // An ordinary phone's headers are far below the limit.
    TEST_ASSERT_TRUE(stateFor("GET / HTTP/1.1\r\nUser-Agent: " + std::string(1500, 'a') + "\r\n\r\n") == State::Done);
}

void test_rejects_malformed_requests() {
    const char* bad[] = {
        "\r\n",
        "GET\r\n",
        "GET /\r\n",
        "GET / HTTP/1.0\r\n",  // can't be told that a list was cut short
        "GET / HTTP/2\r\n",
        " / HTTP/1.1\r\n",
        "GET x HTTP/1.1\r\n",
        "GET / a HTTP/1.1\r\n",
        "GET / HTTP/1.1\r\nno colon\r\n",
        "GET / HTTP/1.1\r\n: no name\r\n",
        "POST / HTTP/1.1\r\nContent-Length: -1\r\n",
        "POST / HTTP/1.1\r\nContent-Length:\r\n",
        "POST / HTTP/1.1\r\nContent-Length: 5x\r\n",
        "POST / HTTP/1.1\r\nContent-Length: 5\r\nContent-Length: 6\r\n",
        "POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n",
    };
    for (const char* text : bad) TEST_ASSERT_TRUE_MESSAGE(stateFor(text) == State::Bad, text);
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_reads_a_get);
    RUN_TEST(test_reads_a_post_up_to_its_length);
    RUN_TEST(test_only_the_exact_page_header_counts);
    RUN_TEST(test_body_limit);
    RUN_TEST(test_head_limit);
    RUN_TEST(test_rejects_malformed_requests);
    return UNITY_END();
}
