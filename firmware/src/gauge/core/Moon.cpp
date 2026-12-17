#include "Moon.h"

#include <cmath>

namespace {

const double PI_ = 3.14159265358979323846;
const double DEG = PI_ / 180.0;
const double JD_UNIX_EPOCH = 2440587.5;
const double DELTA_T_DAYS = 69.0 / 86400.0;  // TT - UT, as on the website
const double AU_KM = 149597870.7;

double sinD(double x) { return std::sin(x * DEG); }
double cosD(double x) { return std::cos(x * DEG); }
double norm360(double x) {
    double r = std::fmod(x, 360.0);
    return r < 0 ? r + 360.0 : r;
}

// Table 47.A: multiples of D, M, M', F; sum-l coefficient (1e-6 deg, sine);
// sum-r coefficient (1e-3 km, cosine). Generated from web/src/utils/moon.ts.
const int TABLE_47A[][6] = {
    {0, 0, 1, 0, 6288774, -20905355},
    {2, 0, -1, 0, 1274027, -3699111},
    {2, 0, 0, 0, 658314, -2955968},
    {0, 0, 2, 0, 213618, -569925},
    {0, 1, 0, 0, -185116, 48888},
    {0, 0, 0, 2, -114332, -3149},
    {2, 0, -2, 0, 58793, 246158},
    {2, -1, -1, 0, 57066, -152138},
    {2, 0, 1, 0, 53322, -170733},
    {2, -1, 0, 0, 45758, -204586},
    {0, 1, -1, 0, -40923, -129620},
    {1, 0, 0, 0, -34720, 108743},
    {0, 1, 1, 0, -30383, 104755},
    {2, 0, 0, -2, 15327, 10321},
    {0, 0, 1, 2, -12528, 0},
    {0, 0, 1, -2, 10980, 79661},
    {4, 0, -1, 0, 10675, -34782},
    {0, 0, 3, 0, 10034, -23210},
    {4, 0, -2, 0, 8548, -21636},
    {2, 1, -1, 0, -7888, 24208},
    {2, 1, 0, 0, -6766, 30824},
    {1, 0, -1, 0, -5163, -8379},
    {1, 1, 0, 0, 4987, -16675},
    {2, -1, 1, 0, 4036, -12831},
    {2, 0, 2, 0, 3994, -10445},
    {4, 0, 0, 0, 3861, -11650},
    {2, 0, -3, 0, 3665, 14403},
    {0, 1, -2, 0, -2689, -7003},
    {2, 0, -1, 2, -2602, 0},
    {2, -1, -2, 0, 2390, 10056},
    {1, 0, 1, 0, -2348, 6322},
    {2, -2, 0, 0, 2236, -9884},
    {0, 1, 2, 0, -2120, 5751},
    {0, 2, 0, 0, -2069, 0},
    {2, -2, -1, 0, 2048, -4950},
    {2, 0, 1, -2, -1773, 4130},
    {2, 0, 0, 2, -1595, 0},
    {4, -1, -1, 0, 1215, -3958},
    {0, 0, 2, 2, -1110, 0},
    {3, 0, -1, 0, -892, 3258},
    {2, 1, 1, 0, -810, 2616},
    {4, -1, -2, 0, 759, -1897},
    {0, 2, -1, 0, -713, -2117},
    {2, 2, -1, 0, -700, 2354},
    {2, 1, -2, 0, 691, 0},
    {2, -1, 0, -2, 596, 0},
    {4, 0, 1, 0, 549, -1423},
    {0, 0, 4, 0, 537, -1117},
    {4, -1, 0, 0, 520, -1571},
    {1, 0, -2, 0, -487, -1739},
    {2, 1, 0, -2, -399, 0},
    {0, 0, 2, -2, -381, -4421},
    {1, 1, 1, 0, 351, 0},
    {3, 0, -2, 0, -340, 0},
    {4, 0, -3, 0, 330, 0},
    {2, -1, 2, 0, 327, 0},
    {0, 2, 1, 0, -323, 1165},
    {1, 1, -1, 0, 299, 0},
    {2, 0, 3, 0, 294, 0},
    {2, 0, -1, -2, 0, 8752},
};

// Table 47.B, leading terms: D, M, M', F; sum-b coefficient (1e-6 deg, sine).
const int TABLE_47B[][5] = {
    {0, 0, 0, 1, 5128122},
    {0, 0, 1, 1, 280602},
    {0, 0, 1, -1, 277693},
    {2, 0, 0, -1, 173237},
    {2, 0, -1, 1, 55413},
    {2, 0, -1, -1, 46271},
    {2, 0, 0, 1, 32573},
    {0, 0, 2, 1, 17198},
    {2, 0, 1, -1, 9266},
    {0, 0, 2, -1, 8822},
    {2, -1, 0, -1, 8216},
    {2, 0, -2, -1, 4324},
    {2, 0, 1, 1, 4200},
    {2, 1, 0, -1, -3359},
    {2, -1, -1, 1, 2463},
    {2, -1, 0, 1, 2211},
    {2, -1, -1, -1, 2065},
    {0, 1, -1, -1, -1870},
    {4, 0, -1, -1, 1828},
    {0, 1, 0, 1, -1794},
};

double eFactor(int m, double E) {
    return m == 0 ? 1.0 : (m == 1 || m == -1) ? E : E * E;
}

struct MoonPosition {
    double lambda;      // ecliptic longitude, degrees
    double beta;        // ecliptic latitude, degrees
    double distanceKm;  // Earth-Moon centers
};

MoonPosition moonPosition(double jde) {
    const double T = (jde - 2451545.0) / 36525.0;
    const double T2 = T * T, T3 = T2 * T, T4 = T3 * T;
    const double Lp = 218.3164477 + 481267.88123421 * T - 0.0015786 * T2 + T3 / 538841 - T4 / 65194000;
    const double D = 297.8501921 + 445267.1114034 * T - 0.0018819 * T2 + T3 / 545868 - T4 / 113065000;
    const double M = 357.5291092 + 35999.0502909 * T - 0.0001536 * T2 + T3 / 24490000;
    const double Mp = 134.9633964 + 477198.8675055 * T + 0.0087414 * T2 + T3 / 69699 - T4 / 14712000;
    const double F = 93.272095 + 483202.0175233 * T - 0.0036539 * T2 - T3 / 3526000 + T4 / 863310000;
    const double A1 = 119.75 + 131.849 * T;
    const double A2 = 53.09 + 479264.29 * T;
    const double A3 = 313.45 + 481266.484 * T;
    const double E = 1 - 0.002516 * T - 0.0000074 * T2;

    double sl = 0, sr = 0, sb = 0;
    for (const auto& t : TABLE_47A) {
        const double arg = t[0] * D + t[1] * M + t[2] * Mp + t[3] * F;
        const double e = eFactor(t[1], E);
        sl += t[4] * e * sinD(arg);
        sr += t[5] * e * cosD(arg);
    }
    for (const auto& t : TABLE_47B) {
        sb += t[4] * eFactor(t[1], E) * sinD(t[0] * D + t[1] * M + t[2] * Mp + t[3] * F);
    }
    sl += 3958 * sinD(A1) + 1962 * sinD(Lp - F) + 318 * sinD(A2);
    sb += -2235 * sinD(Lp) + 382 * sinD(A3) + 175 * sinD(A1 - F) + 175 * sinD(A1 + F) +
          127 * sinD(Lp - Mp) - 115 * sinD(Lp + Mp);

    MoonPosition p;
    p.lambda = norm360(Lp + sl / 1e6);
    p.beta = sb / 1e6;
    p.distanceKm = 385000.56 + sr / 1000;
    return p;
}

// Meeus ch. 25 low-precision Sun: true longitude (deg) and distance (km).
void sunPosition(double jde, double& lambda, double& distanceKm) {
    const double T = (jde - 2451545.0) / 36525.0;
    const double T2 = T * T;
    const double L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T2;
    const double M = 357.52911 + 35999.05029 * T - 0.0001537 * T2;
    const double e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T2;
    const double C = (1.914602 - 0.004817 * T - 0.000014 * T2) * sinD(M) +
                     (0.019993 - 0.000101 * T) * sinD(2 * M) + 0.000289 * sinD(3 * M);
    const double nu = M + C;
    const double R = (1.000001018 * (1 - e * e)) / (1 + e * cosD(nu));
    lambda = norm360(L0 + C);
    distanceKm = R * AU_KM;
}

float clamp01(float v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }

}  // namespace

MoonNow moonAt(int64_t unixSeconds) {
    const double jde = unixSeconds / 86400.0 + JD_UNIX_EPOCH + DELTA_T_DAYS;
    const MoonPosition moon = moonPosition(jde);
    double sunLambda, sunKm;
    sunPosition(jde, sunLambda, sunKm);
    const double elong = norm360(moon.lambda - sunLambda);
    // Geocentric elongation (48.2) and phase angle (48.3).
    const double psi = std::acos(cosD(moon.beta) * cosD(elong));
    const double i = std::atan2(sunKm * std::sin(psi), moon.distanceKm - sunKm * std::cos(psi));
    MoonNow m;
    m.fraction = (1 + std::cos(i)) / 2;
    m.phase = elong / 360.0;
    if (m.phase >= 1.0) m.phase = 0.0;  // guard the rounding edge so phase stays in [0, 1)
    m.distanceKm = moon.distanceKm;
    return m;
}

float moonLight(float x, float y, float radius, const MoonNow& m, bool mirrored) {
    if (mirrored) x = -x;
    const float w2 = radius * radius - y * y;
    const float w = w2 > 0 ? std::sqrt(w2) : 0.0f;
    const float k = 1.0f - 2.0f * static_cast<float>(m.fraction);
    // The terminator is the ellipse x = k*w. Signed horizontal distance to it,
    // in pixels, gives the ~1 px smoothing.
    const float d = m.phase < 0.5 ? x - k * w : -k * w - x;
    return clamp01(0.5f + d);
}

float discCoverage(float x, float y, float radius) {
    const float dist = std::sqrt(x * x + y * y);
    return clamp01(0.5f + (radius - dist));
}
