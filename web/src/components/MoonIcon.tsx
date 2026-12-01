import React from 'react';

/** Path of the lit part of the moon, or null when it is effectively new. */
export function moonLitPath(
    cx: number,
    cy: number,
    r: number,
    fraction: number,
    litRight: boolean,
): string | null {
    if (fraction < 0.01) return null;
    const rx = r * Math.abs(2 * fraction - 1);
    const top = `${cx},${cy - r}`;
    const bot = `${cx},${cy + r}`;
    const inner = litRight ? (fraction < 0.5 ? 0 : 1) : fraction < 0.5 ? 1 : 0;
    const outer = litRight ? 1 : 0;
    return `M${top} A${r},${r} 0 0 ${outer} ${bot} A${rx},${r} 0 0 ${inner} ${top}Z`;
}

interface Props {
    cx: number;
    cy: number;
    r: number;
    fraction: number;
    litRight: boolean;
    tag?: 'P' | 'A';
    king?: boolean;
}

function Crown({ cx, topY, w }: { cx: number; topY: number; w: number }) {
    const h = w * 0.62;
    const x0 = cx - w / 2;
    const d = `M${x0},${topY} L${x0},${topY - h * 0.55} L${x0 + w * 0.25},${topY - h * 0.25} L${cx},${topY - h} L${x0 + w * 0.75},${topY - h * 0.25} L${x0 + w},${topY - h * 0.55} L${x0 + w},${topY} Z`;
    return (
        <g data-testid="moon-crown">
            <path d={d} fill="#F2B705" stroke="#9A6B00" strokeWidth={0.8} strokeLinejoin="round" />
            {[0, 0.5, 1].map((dx) => (
                <circle
                    key={dx}
                    cx={x0 + w * dx}
                    cy={topY - h * (dx === 0.5 ? 1 : 0.55) - 0.6}
                    r={1.1}
                    fill="#9A6B00"
                />
            ))}
        </g>
    );
}

export default function MoonIcon({ cx, cy, r, fraction, litRight, tag, king }: Props) {
    const lit = moonLitPath(cx, cy, r, fraction, litRight);
    const tx = cx + r * 0.85;
    const ty = cy - r * 0.85;
    return (
        <g>
            <circle cx={cx} cy={cy} r={r} fill="#3E4A5B" stroke="#8A96A6" strokeWidth={1} />
            {lit && <path d={lit} fill="#FFF3C4" />}
            <circle cx={cx} cy={cy} r={r} fill="none" stroke="#8A96A6" strokeWidth={1} />
            {king && <Crown cx={cx} topY={cy - r + 1} w={Math.max(11, r * 1.25)} />}
            {tag && (
                <g data-testid="moon-tag">
                    <rect
                        x={tx - 1}
                        y={ty - 6}
                        width={11}
                        height={12}
                        rx={3}
                        fill={tag === 'P' ? '#1565C0' : '#78909C'}
                    />
                    <text x={tx + 4.5} y={ty + 3.5} fontSize={9} fontWeight={700} fill="#fff" textAnchor="middle">
                        {tag}
                    </text>
                </g>
            )}
        </g>
    );
}
