import React, { useEffect, useRef, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    CircularProgress,
    Link,
    List,
    ListItem,
    ListItemButton,
    ListItemText,
    Paper,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import { formatDistance } from '@/utils/distance';
import { Place, searchPlaces } from '@/utils/placeSearch';
import type { Station } from '@/types';

interface PlaceSearchProps {
    /** Resolves to the station now selected, or null. */
    onChoose: (place: Place) => Promise<Station | null>;
    /** True once something else was picked after the place chosen here. */
    isReplaced?: boolean;
}

// Read out by screen readers, but not visible.
const VISUALLY_HIDDEN = {
    position: 'absolute',
    width: '1px',
    height: '1px',
    overflow: 'hidden',
    clipPath: 'inset(50%)',
    whiteSpace: 'nowrap',
} as const;

type Shown =
    | { kind: 'nothing' | 'busy' | 'failed' }
    | { kind: 'places'; places: Place[] }
    | { kind: 'nearest'; station: Station };

/** Finds a town or place by name, and shows the station nearest to the one chosen. */
export default function PlaceSearch({ onChoose, isReplaced = false }: PlaceSearchProps) {
    const [text, setText] = useState('');
    const [shown, setShown] = useState<Shown>({ kind: 'nothing' });
    const status = useRef<HTMLDivElement>(null);

    // The newest search or choice. Starting another one stops it.
    const latest = useRef<AbortController | null>(null);
    useEffect(() => () => latest.current?.abort(), []);

    const start = () => {
        latest.current?.abort();
        latest.current = new AbortController();
        setShown({ kind: 'busy' });
        return latest.current.signal;
    };

    // Only here, never while typing: every search goes to an outside service.
    const search = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!text.trim()) return;
        const signal = start();
        try {
            const places = await searchPlaces(text, signal);
            if (!signal.aborted) setShown({ kind: 'places', places });
        } catch {
            if (!signal.aborted) setShown({ kind: 'failed' });
        }
    };

    const choose = async (place: Place) => {
        // The list is about to go, and would take keyboard focus with it.
        status.current?.focus();
        const signal = start();
        const station = await onChoose(place);
        if (!signal.aborted) setShown(station ? { kind: 'nearest', station } : { kind: 'nothing' });
    };

    const places = shown.kind === 'places' ? shown.places : [];

    return (
        <Box>
            <Stack
                component="form"
                direction="row"
                spacing={1}
                alignItems="center"
                onSubmit={search}
                sx={{ maxWidth: 480 }}
            >
                <TextField
                    id="place-search"
                    label="Search a town or place"
                    placeholder="e.g. Chatham, MA"
                    size="small"
                    fullWidth
                    autoComplete="off"
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    slotProps={{
                        htmlInput: { enterKeyHint: 'search' },
                        // Otherwise the label covers the placeholder until the box has focus.
                        inputLabel: { shrink: true },
                    }}
                />
                <Button type="submit" variant="outlined" disabled={!text.trim()}>Search</Button>
            </Stack>
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
                Searches are sent to Photon, a map search service.{' '}
                <Link href="https://www.openstreetmap.org/copyright" whiteSpace="nowrap">
                    © OpenStreetMap contributors
                </Link>
            </Typography>

            {/* Always here, so that screen readers announce what changes in it. */}
            <Box
                ref={status}
                role="status"
                tabIndex={-1}
                sx={{ width: 'fit-content', outlineOffset: 2, '&:not(:empty)': { mt: 1 } }}
            >
                {shown.kind === 'busy' && <CircularProgress size={20} aria-label="Searching" sx={{ display: 'block' }}/>}
                {shown.kind === 'places' && places.length === 0 && <Typography>No places found.</Typography>}
                {places.length > 0 && (
                    <Box component="span" sx={VISUALLY_HIDDEN}>
                        {`${places.length} ${places.length === 1 ? 'place' : 'places'} found`}
                    </Box>
                )}
                {shown.kind === 'nearest' && !isReplaced && (
                    <Typography>
                        {`Nearest station: ${shown.station.name} (${formatDistance(shown.station.distance)} away)`}
                    </Typography>
                )}
            </Box>
            {shown.kind === 'failed' && (
                <Alert severity="warning" sx={{ mt: 1 }}>
                    Place search isn&apos;t available right now. You can still use the map.
                </Alert>
            )}
            {places.length > 0 && (
                <Paper variant="outlined" sx={{ mt: 1, maxWidth: 480 }}>
                    <List dense disablePadding aria-label="Places found">
                        {places.map((place, index) => (
                            // Two places can have the same label.
                            <ListItem key={index} disablePadding divider={index < places.length - 1}>
                                <ListItemButton onClick={() => choose(place)}>
                                    <ListItemText primary={place.label} sx={{ overflowWrap: 'anywhere' }}/>
                                </ListItemButton>
                            </ListItem>
                        ))}
                    </List>
                </Paper>
            )}
        </Box>
    );
}
