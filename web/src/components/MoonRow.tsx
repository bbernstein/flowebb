import React, { useRef } from 'react';
import MoonIcon from '@/components/MoonIcon';
import { MOON_ROW_HEIGHT } from '@/components/tideChartOptions';
import { MoonDay } from '@/utils/moonDays';
import { PHASE_TEXT, moonAriaLabel } from '@/utils/moonText';
import { nextApsis } from '@/utils/moon';
import { OffsetLookup } from '@/utils/dateTime';
import { MS_PER_DAY, msToPx } from '@/utils/chartScale';
import { DRAG_THRESHOLD_PX } from '@/utils/panController';

export const MOON_CY = 26;
export const MOON_HIT_WIDTH = 36;
/** Approximate width of one label character, in em (12/10 px bold sans). */
export const LABEL_CHAR_EM = 0.6;

interface Props {
    days: MoonDay[];
    windowStart: number;
    pxPerHour: number;
    width: number;
    short: boolean;
    southern: boolean;
    offsetAt: OffsetLookup;
    onHover(key: string | null): void;
    onTap(key: string): void;
}

export default function MoonRow({
    days,
    windowStart,
    pxPerHour,
    width,
    short,
    southern,
    offsetAt,
    onHover,
    onTap,
}: Props) {
    // Pointer-down x per pointerId; events are never stopped so drags still pan.
    const downX = useRef(new Map<number, number>());

    return (
        <svg
            data-testid="moon-row"
            width={width}
            height={MOON_ROW_HEIGHT}
            style={{ position: 'absolute', top: 0, left: 0 }}
        >
            <rect x={0} y={0} width={width} height={MOON_ROW_HEIGHT} fill="#F7F9FC" />
            {/* Half a pixel up, so the 1 px stroke is not half-clipped by the svg edge. */}
            <line
                x1={0}
                x2={width}
                y1={MOON_ROW_HEIGHT - 0.5}
                y2={MOON_ROW_HEIGHT - 0.5}
                stroke="#E3E8EF"
            />
            {days.map((day) => {
                const cx = msToPx(day.noon - windowStart, pxPerHour);
                const tag = day.apsis ? (day.apsis.kind === 'perigee' ? 'P' : 'A') : undefined;
                const text = day.phase ? PHASE_TEXT[day.phase.kind] : null;
                const labelText = text ? (short ? text.short : text.label) : '';
                const labelX = cx + day.radius + (tag ? 12 : 5);
                const fontSize = short ? 10 : 12;
                // Drop a label that would run into the next day's moon hit
                // area (week zoom on a narrow phone): it would be covered by
                // that moon and a tap on it would open the wrong day.
                const nextHitLeft = cx + msToPx(MS_PER_DAY, pxPerHour) - MOON_HIT_WIDTH / 2;
                const labelFits = labelX + labelText.length * fontSize * LABEL_CHAR_EM <= nextHitLeft;
                return (
                    <g
                        key={day.key}
                        data-moon-key={day.key}
                        role="img"
                        aria-label={moonAriaLabel(day, nextApsis(day.ref), offsetAt)}
                        onPointerEnter={(e) => {
                            if (e.pointerType === 'mouse') onHover(day.key);
                        }}
                        onPointerLeave={(e) => {
                            if (e.pointerType === 'mouse') onHover(null);
                        }}
                        onPointerDown={(e) => {
                            if (e.pointerType === 'mouse') return;
                            downX.current.set(e.pointerId, e.clientX);
                        }}
                        onPointerUp={(e) => {
                            if (e.pointerType === 'mouse') return;
                            const x0 = downX.current.get(e.pointerId);
                            downX.current.delete(e.pointerId);
                            if (x0 !== undefined && Math.abs(e.clientX - x0) <= DRAG_THRESHOLD_PX) {
                                onTap(day.key);
                            }
                        }}
                        onPointerCancel={(e) => downX.current.delete(e.pointerId)}
                    >
                        <rect
                            x={cx - MOON_HIT_WIDTH / 2}
                            y={0}
                            width={MOON_HIT_WIDTH}
                            height={MOON_ROW_HEIGHT}
                            fill="transparent"
                        />
                        <MoonIcon
                            cx={cx}
                            cy={MOON_CY}
                            r={day.radius}
                            fraction={day.fraction}
                            litRight={day.waxing !== southern}
                            tag={tag}
                            king={day.king}
                        />
                        {text && labelFits && (
                            <text
                                x={labelX}
                                y={MOON_CY + 4}
                                fontSize={fontSize}
                                fontWeight={600}
                                fill={day.king ? '#9A6B00' : '#455A64'}
                            >
                                {labelText}
                            </text>
                        )}
                    </g>
                );
            })}
        </svg>
    );
}
