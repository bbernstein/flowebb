import React, { useId } from 'react';
import { Box } from '@mui/material';
import { ApsisEvent } from '@/utils/moon';
import { MoonDay, closeness } from '@/utils/moonDays';
import { OffsetLookup } from '@/utils/dateTime';
import { formatKm, kingTideText, moonTitle, trendText } from '@/utils/moonText';

export const MOON_CARD_WIDTH = 260;
export const GAUGE_WIDTH = 222;
/** Card width not taken by the gauge (padding, border and slack). */
const GAUGE_INSET = MOON_CARD_WIDTH - GAUGE_WIDTH;

interface MoonDetailsProps {
    day: MoonDay;
    next: ApsisEvent;
    offsetAt: OffsetLookup;
    left: number;
    top: number;
    /** Card width; narrower than MOON_CARD_WIDTH on a narrow viewport. */
    width?: number;
}

/** Display-only card describing one day's moon; the chart positions it. */
export default function MoonDetails({ day, next, offsetAt, left, top, width = MOON_CARD_WIDTH }: MoonDetailsProps) {
    const gradId = `moon-gauge-${useId().replace(/:/g, '')}`;
    const { name, when } = moonTitle(day, offsetAt);
    const gaugeWidth = Math.max(0, width - GAUGE_INSET);
    const cx = 6 + closeness(day.distanceKm) * (gaugeWidth - 12);
    return (
        <Box
            data-testid="moon-details"
            aria-hidden="true"
            style={{ left, top, pointerEvents: 'none' }}
            sx={{
                position: 'absolute',
                zIndex: 2,
                width,
                boxSizing: 'border-box',
                bgcolor: '#fff',
                color: '#222',
                border: '1px solid #bbb',
                borderRadius: '6px',
                boxShadow: '0 2px 8px rgba(0,0,0,.18)',
                fontSize: '12px',
                lineHeight: 1.4,
                py: '8px',
                px: '10px',
            }}
        >
            <div>
                <b>{name}</b> · {when}
            </div>
            <Box sx={{ color: '#666' }}>{Math.round(day.fraction * 100)}% lit</Box>
            {day.king && day.phase && (
                <Box sx={{ color: '#9A6B00', mt: '4px' }}>{kingTideText(day.phase.kind === 'new' ? 'new' : 'full')}</Box>
            )}
            <Box sx={{ mt: '6px', mb: '2px' }}>
                <b>{formatKm(day.distanceKm)}</b> away
            </Box>
            <svg width={gaugeWidth} height={32} role="presentation">
                <defs>
                    <linearGradient id={gradId} x1="0" x2="1">
                        <stop offset="0" stopColor="#E3E8EF" />
                        <stop offset="1" stopColor="#1565C0" />
                    </linearGradient>
                </defs>
                <rect x={0} y={7} width={gaugeWidth} height={8} rx={4} fill={`url(#${gradId})`} />
                <circle data-testid="moon-gauge-marker" cx={cx} cy={11} r={6} fill="#fff" stroke="#333" strokeWidth={1.5} />
                <text x={0} y={29} fontSize={10} fill="#666">
                    Farthest (apogee)
                </text>
                <text x={gaugeWidth} y={29} fontSize={10} fill="#666" textAnchor="end">
                    Closest (perigee)
                </text>
            </svg>
            <div>{trendText(day, next, offsetAt)}</div>
        </Box>
    );
}
