// FlowEbb tide gauge: round 240x240 LCD (Waveshare ESP32-S3-LCD-1.28).
#include <Arduino.h>

#include "Board.h"
#include "core/ChartMath.h"

static Board lcd;
static LGFX_Sprite canvas(&lcd);

// Arduino's event task also reads every finished Wi-Fi scan, and reading empties
// the list. It often beat Bluetooth setup to it, so the phone app was told there
// were no networks. The linker (--wrap in platformio.ini) sends that call here
// instead. WiFi.scanNetworks() therefore does not work in this program.
extern "C" void __wrap__ZN13WiFiScanClass9_scanDoneEv() {}

void setup() {
    Serial.begin(115200);
    lcd.init();
    lcd.setBrightness(180);
    canvas.setColorDepth(16);
    canvas.setPsram(true);
    if (!canvas.createSprite(SCREEN, SCREEN)) Serial.println("No memory for the screen buffer");
    canvas.fillScreen(TFT_BLACK);
    canvas.setFont(&fonts::FreeSansBold12pt7b);
    canvas.setTextDatum(textdatum_t::middle_center);
    canvas.setTextColor(TFT_WHITE);
    canvas.drawString("FlowEbb", CENTER, CENTER);
    canvas.pushSprite(0, 0);
}

void loop() { delay(1000); }
