import React from 'react';
import { Box } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { YRange, yTicks } from '@/utils/chartScale';
import { plotYFor } from '@/components/tideChartOptions';

const formatTick = (v: number): string => {
    const n = v === 0 ? 0 : v; // yTicks can emit -0
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
};

/**
 * Height labels pinned over the left edge of the chart viewport, aligned with
 * the strip's gridlines. Drags pass through it.
 */
export default function YAxisOverlay({ range }: { range: YRange }) {
    const ticks = yTicks(range);
    return (
        <Box
            data-testid="y-axis-overlay"
            aria-hidden="true"
            style={{ pointerEvents: 'none' }}
            sx={{ position: 'absolute', left: 0, top: 0, bottom: 0, fontSize: '12px' }}
        >
            {ticks.map((v, i) => (
                <Box
                    // Keyed by index: a short, ordered list (and yTicks can emit -0).
                    key={i}
                    component="span"
                    data-testid="y-axis-label"
                    style={{ top: plotYFor(v, range) }}
                    sx={(theme) => ({
                        position: 'absolute',
                        left: 0,
                        transform: 'translateY(-50%)',
                        px: 0.5,
                        borderRadius: 0.5,
                        lineHeight: 1.4,
                        whiteSpace: 'nowrap',
                        color: theme.palette.text.secondary,
                        bgcolor:
                            theme.palette.mode === 'dark'
                                ? alpha(theme.palette.background.paper, 0.75)
                                : 'rgba(255,255,255,0.75)',
                    })}
                >
                    {i === ticks.length - 1 ? `${formatTick(v)} ft` : formatTick(v)}
                </Box>
            ))}
        </Box>
    );
}
