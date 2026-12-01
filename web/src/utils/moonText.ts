import { ApsisEvent, PhaseKind } from '@/utils/moon';
import { MoonDay } from '@/utils/moonDays';
import { OffsetLookup, formatStationTime } from '@/utils/dateTime';
import { dayKeyAt } from '@/utils/tideDays';
import { formatDayLabel } from '@/components/tideChartOptions';

export const PHASE_TEXT: Record<PhaseKind, { label: string; short: string; name: string }> = {
    new: { label: 'New', short: 'N', name: 'New moon' },
    first: { label: '1st Q', short: '1Q', name: 'First quarter' },
    full: { label: 'Full', short: 'F', name: 'Full moon' },
    last: { label: '3rd Q', short: '3Q', name: 'Last quarter' },
};

/** Name of the moon's shape for a cycle position 0..1 (0 new, 0.5 full). */
export function phaseNameAt(phase: number): string {
    if (phase < 0.25) return 'Waxing crescent';
    if (phase < 0.5) return 'Waxing gibbous';
    if (phase < 0.75) return 'Waning gibbous';
    return 'Waning crescent';
}

export function formatKm(km: number): string {
    return `${(Math.round(km / 100) * 100).toLocaleString('en-US')} km`;
}

const keyMs = (key: string) => {
    const [y, m, d] = key.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
};

export function relativeDay(fromKey: string, toKey: string): string {
    const n = Math.round((keyMs(toKey) - keyMs(fromKey)) / 86_400_000);
    if (n === 0) return 'today';
    if (n === 1) return 'tomorrow';
    return `in ${n} days`;
}

export function moonTitle(day: MoonDay, offsetAt: OffsetLookup): { name: string; when: string } {
    if (day.phase) {
        return {
            name: PHASE_TEXT[day.phase.kind].name,
            when: `${formatDayLabel(day.phase.t, offsetAt)}, ${formatStationTime(day.phase.t, offsetAt(day.phase.t))}`,
        };
    }
    return { name: phaseNameAt(day.cycle), when: formatDayLabel(day.noon, offsetAt) };
}

export function kingTideText(kind: 'new' | 'full'): string {
    return `♛ King tide: ${kind} moon near perigee. Expect extra-high highs and extra-low lows over the next ~3 days.`;
}

const apsisPlain = (kind: ApsisEvent['kind']) =>
    kind === 'perigee' ? 'Closest point (perigee)' : 'Farthest point (apogee)';

export function trendText(day: MoonDay, next: ApsisEvent, offsetAt: OffsetLookup): string {
    if (day.apsis) {
        const when = relativeDay(day.key, dayKeyAt(day.apsis.t, offsetAt));
        return `${apsisPlain(day.apsis.kind)} ${when} at ${formatStationTime(day.apsis.t, offsetAt(day.apsis.t))}`;
    }
    const arrow = next.kind === 'perigee' ? '↘ Getting closer' : '↗ Moving away';
    const when = relativeDay(day.key, dayKeyAt(next.t, offsetAt));
    return `${arrow} · ${next.kind} ${formatDayLabel(next.t, offsetAt)} (${when})`;
}

/**
 * Screen-reader text for a moon: everything the (aria-hidden) details card
 * shows, without the card's arrow glyphs.
 */
export function moonAriaLabel(day: MoonDay, next: ApsisEvent, offsetAt: OffsetLookup): string {
    const { name, when } = moonTitle(day, offsetAt);
    const parts = [name, when, `${Math.round(day.fraction * 100)}% lit`];
    if (day.king) parts.push('king tide');
    parts.push(formatKm(day.distanceKm));
    if (day.apsis) {
        const at = formatStationTime(day.apsis.t, offsetAt(day.apsis.t));
        parts.push(`${day.apsis.kind === 'perigee' ? 'closest point (perigee)' : 'farthest point (apogee)'} at ${at}`);
    } else {
        const when = relativeDay(day.key, dayKeyAt(next.t, offsetAt));
        parts.push(next.kind === 'perigee' ? 'getting closer' : 'moving away');
        parts.push(`${next.kind} ${formatDayLabel(next.t, offsetAt)} (${when})`);
    }
    return parts.join(', ');
}
