#pragma once
// Waveshare ESP32-S3-LCD-1.28: GC9A01 240x240 round LCD on SPI.
#define LGFX_USE_V1
#include <LovyanGFX.hpp>

class Board : public lgfx::LGFX_Device {
    lgfx::Panel_GC9A01 panel;
    lgfx::Bus_SPI bus;
    lgfx::Light_PWM light;

public:
    Board() {
        auto b = bus.config();
        b.spi_host = SPI2_HOST;
        b.spi_mode = 0;
        b.freq_write = 40000000;
        b.spi_3wire = true;
        b.pin_sclk = 10;
        b.pin_mosi = 11;
        b.pin_miso = -1;
        b.pin_dc = 8;
        bus.config(b);
        panel.setBus(&bus);

        auto p = panel.config();
        p.pin_cs = 9;
        p.pin_rst = 12;
        p.pin_busy = -1;
        p.panel_width = 240;
        p.panel_height = 240;
        p.readable = false;
        p.invert = true;
        panel.config(p);

        auto l = light.config();
        l.pin_bl = 40;
        l.freq = 12000;
        l.pwm_channel = 7;
        light.config(l);
        panel.setLight(&light);
        setPanel(&panel);
    }
};
