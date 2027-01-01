import React, { RefObject, useEffect, useRef, useState } from 'react';
import { useApolloClient } from '@apollo/client';
import {
    Alert,
    Box,
    Button,
    Checkbox,
    CircularProgress,
    FormControlLabel,
    FormGroup,
    Paper,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import { DEVICE_SETTINGS_QUERY, DeviceSettings, SET_DEVICE_SETTINGS_MUTATION } from '@/context/deviceSettings';
import type { useGaugeLinks } from '@/hooks/useGaugeLinks';
import { deviceKey, gaugeLink } from '@/utils/gaugeLink';
import type { Gauge } from '@/utils/gaugeStorage';

type GaugeLinks = ReturnType<typeof useGaugeLinks>;

interface GaugePanelProps {
    links: GaugeLinks;
    /** The station the visitor picked, never one the site chose by itself. */
    picked: { id: string; name: string; state: string | null } | null;
    /** Called after sending, and when switching gauges. */
    onClearPick: () => void;
}

// The names and choices on the gauge's own page.
const SCREENS = [
    { id: 'tide', label: 'Tide chart' },
    { id: 'moon', label: 'Moon' },
];
const INTERVALS = [
    { seconds: 10, label: '10 seconds' },
    { seconds: 30, label: '30 seconds' },
    { seconds: 60, label: '1 minute' },
    { seconds: 300, label: '5 minutes' },
];
// What a gauge does before anything is sent to it.
const DEFAULT_SCREENS = SCREENS.map((screen) => screen.id);
const DEFAULT_INTERVAL = 30;
const SAVE_WAIT_MS = 30_000;

/** Resolves when `save` ends, or after 30 seconds if it hasn't by then. */
async function waitForSave(save: Promise<unknown>) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([save, new Promise((resolve) => {
        timer = setTimeout(resolve, SAVE_WAIT_MS);
    })]);
    clearTimeout(timer);
}

const stationText = ({ name, state }: { name: string; state: string | null }) =>
    state ? `${name}, ${state}` : name;

/** When something was sent, in the viewer's own time zone. */
const sentTime = (updatedAt: string) => new Date(updatedAt).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
});

/** Sends the picked station and the screen choices to a linked tide gauge. */
export default function GaugePanel({ links, picked, onClearPick }: GaugePanelProps) {
    const { gauges, selected } = links;
    const secret = selected?.secret ?? null;

    // Here rather than in the gauge list, because opening a link or removing a
    // gauge switches too.
    const previousSecret = useRef(secret);
    useEffect(() => {
        const switched = previousSecret.current !== null && previousSecret.current !== secret;
        previousSecret.current = secret;
        if (switched) onClearPick();
    }, [secret, onClearPick]);

    // Saves still running, by secret. Here because they outlast GaugeSettings,
    // which is replaced when the visitor switches gauges.
    const saves = useRef(new Map<string, Promise<unknown>>());
    const panel = useRef<HTMLDivElement>(null);

    if (!selected) return null;

    return (
        // Padding, so that the page can scroll clear of the fixed BuildInfo bar.
        <Box sx={{ pb: 6 }}>
            <Paper
                ref={panel}
                component="section"
                aria-label="Tide gauge settings"
                tabIndex={-1}
                variant="outlined"
                sx={{ p: 2 }}
            >
                <Stack spacing={2} alignItems="flex-start">
                    {/* The values are positions, to keep the secrets out of the page. */}
                    <TextField
                        select
                        id="gauge-choice"
                        label="Tide gauge"
                        size="small"
                        value={gauges.findIndex((gauge) => gauge.secret === secret)}
                        onChange={(event) => links.select(gauges[Number(event.target.value)].secret)}
                        slotProps={{ select: { native: true } }}
                        sx={{ minWidth: 200, maxWidth: '100%' }}
                    >
                        {gauges.map((gauge, index) => (
                            <option key={gauge.secret} value={index}>{gauge.label}</option>
                        ))}
                    </TextField>
                    {/* The key gives each gauge its own state, so nothing survives a switch. */}
                    <GaugeSettings
                        key={selected.secret}
                        secret={selected.secret}
                        picked={picked}
                        onClearPick={onClearPick}
                        saves={saves}
                        panel={panel}
                    />
                    <GaugeActions key={`actions-${selected.secret}`} gauge={selected} links={links}/>
                </Stack>
            </Paper>
        </Box>
    );
}

interface GaugeSettingsProps extends Pick<GaugePanelProps, 'picked' | 'onClearPick'> {
    secret: string;
    saves: RefObject<Map<string, Promise<unknown>>>;
    panel: RefObject<HTMLElement>;
}

function GaugeSettings({ secret, picked, onClearPick, saves, panel }: GaugeSettingsProps) {
    const client = useApolloClient();
    const [loading, setLoading] = useState<'loading' | 'failed' | 'loaded'>('loading');
    const [attempt, setAttempt] = useState(1);
    const [lastSent, setLastSent] = useState<DeviceSettings | null>(null);
    const [screens, setScreens] = useState(DEFAULT_SCREENS);
    const [intervalSeconds, setIntervalSeconds] = useState(DEFAULT_INTERVAL);
    const [sending, setSending] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');

    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            setLoading('loading');
            try {
                // Otherwise the answer could be what this save is replacing.
                const save = saves.current?.get(secret);
                if (save) await waitForSave(save);
                if (cancelled) return;
                const key = await deviceKey(secret);
                // Rejects on GraphQL errors, so a null here means that nothing is stored.
                const { data } = await client.query<{ deviceSettings: DeviceSettings | null }>({
                    query: DEVICE_SETTINGS_QUERY,
                    variables: { key },
                    fetchPolicy: 'network-only',
                });
                if (cancelled) return;
                const stored = data.deviceSettings;
                setLastSent(stored);
                if (stored) {
                    setScreens(DEFAULT_SCREENS.filter((id) => stored.screens.includes(id)));
                    // Only an interval on the list, so that what is shown is what is sent.
                    const isListed = INTERVALS.some(({ seconds }) => seconds === stored.intervalSeconds);
                    setIntervalSeconds(isListed ? stored.intervalSeconds : DEFAULT_INTERVAL);
                }
                setLoading('loaded');
            } catch {
                if (!cancelled) setLoading('failed');
            }
        };
        void load();
        return () => {
            cancelled = true;
        };
    }, [client, secret, attempt, saves]);

    // For an answer to a send that arrives after a switch or another pick.
    const mounted = useRef(false);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    const latestPick = useRef(picked);
    useEffect(() => {
        latestPick.current = picked;
    }, [picked]);
    const pickedId = picked?.id;
    useEffect(() => {
        setSending((current) => (current === 'failed' ? 'idle' : current));
    }, [pickedId]);

    if (loading === 'loading') return <CircularProgress size={24} aria-label="Loading what was last sent"/>;
    if (loading === 'failed') {
        const tryAgain = () => {
            // The button is about to go, and would take keyboard focus with it.
            panel.current?.focus();
            setAttempt(attempt + 1);
        };
        return (
            <Alert
                severity="error"
                sx={{ alignSelf: 'stretch' }}
                action={
                    <Button color="inherit" size="small" onClick={tryAgain}>Try again</Button>
                }
            >
                Couldn&apos;t load what was last sent.
            </Alert>
        );
    }

    const station = picked ?? lastSent?.station ?? null;

    const send = async () => {
        if (!station) return;
        setSending('sending');
        const save = client.mutate<{ setDeviceSettings: DeviceSettings }>({
            mutation: SET_DEVICE_SETTINGS_MUTATION,
            variables: { secret, settings: { stationId: station.id, screens, intervalSeconds } },
        });
        // Only its end matters to a load that waits for it.
        const ended = save.catch(() => {}).then(() => {
            // A newer save may have started, if a load gave up waiting for this one.
            if (saves.current?.get(secret) === ended) saves.current.delete(secret);
        });
        saves.current?.set(secret, ended);
        try {
            const { data } = await save;
            if (!mounted.current) return;
            if (!data) throw new Error('no answer');
            setLastSent(data.setDeviceSettings);
            setSending('sent');
            if (latestPick.current?.id === picked?.id) onClearPick();
        } catch {
            // The failure is not about a station picked since then.
            if (mounted.current) setSending(latestPick.current?.id === picked?.id ? 'failed' : 'idle');
        }
    };

    const toggle = (id: string) => {
        setScreens(DEFAULT_SCREENS.filter((screen) => screens.includes(screen) !== (screen === id)));
        setSending('idle');
    };

    return (
        <>
            <Box>
                <Typography variant="body2" color="text.secondary">
                    {lastSent
                        ? `Last sent: ${stationText(lastSent.station)} (${sentTime(lastSent.updatedAt)})`
                        : 'Nothing sent yet'}
                </Typography>
                <Typography>
                    {station ? `Station to send: ${stationText(station)}` : 'Pick a station on the map'}
                </Typography>
            </Box>
            <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" columnGap={2} rowGap={1}>
                <FormGroup row role="group" aria-label="Screens">
                    {SCREENS.map(({ id, label }) => (
                        <FormControlLabel
                            key={id}
                            label={label}
                            disabled={sending === 'sending'}
                            control={<Checkbox checked={screens.includes(id)} onChange={() => toggle(id)}/>}
                        />
                    ))}
                </FormGroup>
                {screens.length > 1 && (
                    <TextField
                        select
                        id="gauge-interval"
                        label="Change every"
                        size="small"
                        value={intervalSeconds}
                        disabled={sending === 'sending'}
                        onChange={(event) => {
                            setIntervalSeconds(Number(event.target.value));
                            setSending('idle');
                        }}
                        slotProps={{ select: { native: true } }}
                        sx={{ minWidth: 140 }}
                    >
                        {INTERVALS.map(({ seconds, label }) => (
                            <option key={seconds} value={seconds}>{label}</option>
                        ))}
                    </TextField>
                )}
            </Stack>
            <Button
                variant="contained"
                onClick={send}
                disabled={!station || screens.length === 0 || sending === 'sending'}
            >
                Send to gauge
            </Button>
            {/* A station picked since then has not been sent. */}
            {sending === 'sent' && !picked && (
                <Alert severity="success" sx={{ alignSelf: 'stretch' }}>
                    Sent. Your gauge checks once an hour while it is online. To change it now, unplug it
                    and plug it back in.
                </Alert>
            )}
            {sending === 'failed' && (
                <Alert severity="error" sx={{ alignSelf: 'stretch' }}>Couldn&apos;t send. Try again.</Alert>
            )}
        </>
    );
}

function GaugeActions({ gauge, links }: { gauge: Gauge; links: GaugeLinks }) {
    // The new name while it is being typed.
    const [name, setName] = useState<string | null>(null);
    const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
    const link = gaugeLink(gauge.secret);

    const copyLink = async () => {
        try {
            // Missing in some browsers, and refused in others.
            await navigator.clipboard.writeText(link);
            setCopy('copied');
        } catch {
            setCopy('failed');
        }
    };

    const saveName = (event: React.FormEvent) => {
        event.preventDefault();
        links.rename(gauge.secret, name ?? '');
        setName(null);
    };

    return (
        <Stack useFlexGap spacing={1} alignItems="flex-start" sx={{ alignSelf: 'stretch' }}>
            {name !== null && (
                <Stack component="form" direction="row" spacing={1} onSubmit={saveName}>
                    <TextField
                        id="gauge-name"
                        label="Gauge name"
                        size="small"
                        autoFocus
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                    />
                    <Button type="submit" disabled={!name.trim()}>Save</Button>
                    <Button onClick={() => setName(null)}>Cancel</Button>
                </Stack>
            )}
            {/* Pulled left so that the button text lines up with the rest. */}
            <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" columnGap={1} sx={{ ml: '-5px' }}>
                <Button size="small" onClick={() => setName(gauge.label)}>Rename</Button>
                <Button size="small" color="error" onClick={() => links.remove(gauge.secret)}>
                    Remove from this browser
                </Button>
                <Button size="small" onClick={copyLink}>Copy private link</Button>
                <Typography variant="caption" color="text.secondary" sx={{ px: '5px' }}>
                    Anyone with this link can change this gauge.
                </Typography>
            </Stack>
            <Typography variant="body2" role="status">{copy === 'copied' && 'Link copied'}</Typography>
            {copy === 'failed' && (
                <TextField
                    id="gauge-link"
                    label="Private link"
                    helperText="Copy this link by hand."
                    size="small"
                    fullWidth
                    value={link}
                    onFocus={(event) => event.target.select()}
                    slotProps={{ htmlInput: { readOnly: true } }}
                />
            )}
        </Stack>
    );
}
