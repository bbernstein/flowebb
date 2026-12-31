"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { TideInfo } from "@/components/TideInfo";
import { Alert, Box, CircularProgress, Container, Stack, Typography, } from "@mui/material";
import { styled } from "@mui/material/styles";
import { locationStorage, stationStorage } from "@/utils/storage";
import { TideProvider } from "@/context/TideContext";
import LocationButton from "@/components/LocationButton";
import GaugePanel from "@/components/GaugePanel";
import PlaceSearch from "@/components/PlaceSearch";
import { useStationContext } from "@/context/StationContext";
import { useGaugeLinks } from "@/hooks/useGaugeLinks";
import { DEFAULT_LOCATION, GEOLOCATION_FALLBACK_MS } from "@/utils/initialLocation";
import type { Place } from "@/utils/placeSearch";
import { Station } from "@/types";

const TideInfoContainer = styled(Box)(({}) => ({
    // Station title + tide card (status, 344 px chart with its moon row, Now button row).
    height: "604px",
    transition: "all 0.3s ease",
    opacity: 1,
    transform: "translateY(0)",
    "&.hidden": {
        opacity: 0,
        height: 0,
        transform: "translateY(-20px)",
        overflow: "hidden",
    },
}));

const PageContent = styled(Box)({
    position: "relative",
});

const MapContainer = styled(Box)(({ theme }) => ({
    height: "400px",
    borderRadius: theme.shape.borderRadius,
    overflow: "hidden",
    border: `1px solid ${ theme.palette.divider }`,
    marginBottom: theme.spacing(4),
    transition: "transform 0.3s ease",
}));

const Map = dynamic(() => import("@/components/Map"), { ssr: false });

// Add this styled component for the logo
const LogoContainer = styled(Box)(({ theme }) => ({
    width: "90px", // Adjusted to maintain aspect ratio with 30px height (300:100 = 90:30)
    margin: "0 auto",
    padding: theme.spacing(1), // Reduced padding
    marginTop: theme.spacing(2), // This plus the Container's py will give us roughly 50px total
    "@media (max-width: 600px)": {
        width: "75px", // Proportionally smaller for mobile
    },
}));

function saveStation(station: Station) {
    stationStorage.set({
        id: station.id,
        name: station.name,
        timeZoneOffset: station.timeZoneOffset,
    });
}

export default function Home() {
    const [location, setLocation] = useState<{ lat: number; lon: number } | null>(
        null
    );
    // The stations on the map. The context's own list changes with every answer,
    // even one that is too late to use.
    const [stations, setStations] = useState<Station[]>([]);
    const [selectedStationId, setSelectedStationId] = useState<string | null>(
        null
    );
    const [displayStationId, setDisplayStationId] = useState<string | null>(null);
    const [error, setError] = useState<string>("");
    const [loading, setLoading] = useState(true);
    const [locationLoading, setLocationLoading] = useState(false);
    const { fetchStations } = useStationContext();
    // Here, and not in GaugePanel, because this component is always mounted.
    const gaugeLinks = useGaugeLinks();
    // Set only when the visitor picks a station, never by the first load, so
    // that a gauge can't be sent a station nobody chose.
    const [pickedStation, setPickedStation] = useState<Station | null>(null);
    const clearPick = useCallback(() => setPickedStation(null), []);
    const gaugeSecret = gaugeLinks.selected?.secret;
    const currentGauge = useRef(gaugeSecret);
    // The gauge the latest pick is for: the one selected when it was made or, if
    // there was none, the first one linked after that.
    const pickGauge = useRef(gaugeSecret);
    useEffect(() => {
        currentGauge.current = gaugeSecret;
        pickGauge.current ??= gaugeSecret;
    }, [gaugeSecret]);

    // Set once the visitor picks a location themselves, so a late geolocation
    // answer does not move the map away from their choice.
    const userPickedLocation = useRef(false);
    // Raised by every pick, so that an answer for an older one can be ignored.
    const latestPick = useRef(0);
    const endLatestPick = useRef(() => {});
    // Whether something else was picked after the last place chosen in PlaceSearch.
    const [placeReplaced, setPlaceReplaced] = useState(false);

    useEffect(() => {
        let cancelled = false;
        let latestRequest = 0;
        let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

        const storedStation = stationStorage.get();
        const storedLocation = locationStorage.get();

        // Every first-load path ends here, so the spinner always clears (issue #13).
        const loadAt = async (
            loc: { lat: number; lon: number },
            preferredStationId: string | null
        ) => {
            const request = ++latestRequest;
            setLocation(loc);
            setError("");
            try {
                const newStations = await fetchStations(loc.lat, loc.lon);
                if (cancelled || request !== latestRequest || userPickedLocation.current) {
                    return;
                }
                setStations(newStations);
                if (newStations.length === 0) {
                    setSelectedStationId(null);
                    setDisplayStationId(null);
                    setError("No tide stations found near this location");
                    return;
                }
                const preferred = preferredStationId
                    ? newStations.find((s) => s.id === preferredStationId)
                    : undefined;
                // Decision 0029: a new location shows its nearest station right away.
                const station = preferred ?? newStations[0];
                setSelectedStationId(station.id);
                setDisplayStationId(station.id);
                if (!preferred) saveStation(station);
            } catch (err) {
                if (cancelled || request !== latestRequest || userPickedLocation.current) return;
                console.error("Error loading stations:", err);
                setError("Failed to load stations");
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        if (storedLocation) {
            void loadAt(storedLocation, storedStation?.id ?? null);
        } else if (!navigator.geolocation) {
            locationStorage.set(DEFAULT_LOCATION);
            void loadAt(DEFAULT_LOCATION, null);
        } else {
            // Some browsers never call back when the prompt is dismissed, so show
            // the default location after a while. That fallback is not saved, so
            // the next visit asks again. If the visitor allows location later, the
            // real position still replaces the fallback (decision 0036).
            let answered = false;
            let fellBack = false;
            fallbackTimer = setTimeout(() => {
                fellBack = true;
                void loadAt(DEFAULT_LOCATION, null);
            }, GEOLOCATION_FALLBACK_MS);

            navigator.geolocation.getCurrentPosition(
                (position) => {
                    if (cancelled || answered) return;
                    answered = true;
                    clearTimeout(fallbackTimer);
                    if (userPickedLocation.current) return;
                    const newLocation = {
                        lat: position.coords.latitude,
                        lon: position.coords.longitude,
                    };
                    locationStorage.set(newLocation);
                    void loadAt(newLocation, null);
                },
                () => {
                    if (cancelled || answered) return;
                    answered = true;
                    clearTimeout(fallbackTimer);
                    if (fellBack) return; // already showing the default location
                    locationStorage.set(DEFAULT_LOCATION);
                    void loadAt(DEFAULT_LOCATION, null);
                }
            );
        }

        return () => {
            cancelled = true;
            clearTimeout(fallbackTimer);
        };
        // fetchStations is memoized in StationProvider (issue #4), so this runs once on mount.
    }, [fetchStations]);

    // Call as soon as the visitor picks something. It notes which gauge is
    // selected, and takes over from any pick still being looked up.
    const startPick = () => {
        const pick = ++latestPick.current;
        pickGauge.current = currentGauge.current;
        endLatestPick.current();
        const replaced = new Promise<null>((resolve) => {
            endLatestPick.current = () => resolve(null);
        });
        setLocationLoading(false);
        setPlaceReplaced(true);
        return {
            isLatest: () => pick === latestPick.current,
            /** Resolves once a newer pick takes over. */
            replaced,
        };
    };

    // Moves the map to a location the visitor picked and selects its nearest
    // station (decision 0029). Resolves to that station, or to null if there is
    // none, the lookup failed or a newer pick took over.
    const pickNearest = async (lat: number, lon: number, pick = startPick()): Promise<Station | null> => {
        userPickedLocation.current = true;
        try {
            // Fetch first, then update all state together.
            // Apollo may never answer a lookup once a newer one has started.
            const newStations = await Promise.race([fetchStations(lat, lon), pick.replaced]);
            if (!newStations || !pick.isLatest()) return null;
            const nearest = newStations[0] ?? null;
            setLocation({ lat, lon });
            locationStorage.set({ lat, lon });
            setError("");
            setStations(newStations);
            setSelectedStationId(nearest?.id ?? null);
            setDisplayStationId(nearest?.id ?? null);
            if (nearest) saveStation(nearest);
            if (pickGauge.current === currentGauge.current) setPickedStation(nearest);
            return nearest;
        } catch (error) {
            if (!pick.isLatest()) return null;
            console.error("Error looking up stations:", error);
            setError("Failed to load stations");
            return null;
        }
    };

    const handleMapClick = (lat: number, lon: number) => {
        void pickNearest(lat, lon);
    };

    const handlePlaceChoice = ({ lat, lon }: Place) => {
        const pick = startPick();
        setPlaceReplaced(false);
        return pickNearest(lat, lon, pick);
    };

    const getLocationAndStations = () => {
        if (!navigator.geolocation) {
            setError("Geolocation is not supported by your browser");
            return;
        }

        const pick = startPick();
        setLocationLoading(true);
        navigator.geolocation.getCurrentPosition(
            async (position) => {
                if (!pick.isLatest()) return;
                await pickNearest(position.coords.latitude, position.coords.longitude, pick);
                // A newer pick has already stopped this spinner, and may have its own.
                if (pick.isLatest()) setLocationLoading(false);
            },
            () => {
                if (!pick.isLatest()) return;
                setError("Unable to retrieve your location");
                setLocationLoading(false);
            },
            {
                timeout: 10000, // 10 second timeout
                maximumAge: 0, // Don't use cached position
                enableHighAccuracy: true,
            }
        );
    };

    const handleStationSelect = (stationId: string) => {
        startPick();
        userPickedLocation.current = true;
        setSelectedStationId(stationId);
        setDisplayStationId(stationId);

        const selectedStation = stations.find(
            (station) => station.id === stationId
        );
        if (selectedStation) {
            saveStation(selectedStation);
            setPickedStation(selectedStation);
        }
    };

    const displayStation = stations.find(
        (station) => station.id === displayStationId
    );

    return (
        <Container maxWidth="lg" sx={ { py: 4 } }>
            <Stack spacing={ 1 }>
                <LogoContainer>
                    <Image
                        src="/logo-animated.svg"
                        alt="Flow Ebb Logo"
                        width={ 200 }
                        height={ 75 }
                        priority
                    />
                </LogoContainer>

                { gaugeLinks.notice && (
                    <Alert severity={ gaugeLinks.notice.severity }>{ gaugeLinks.notice.text }</Alert>
                ) }
                { error && <Alert severity="error">{ error }</Alert> }

                {/* Add loading check here */ }
                { loading ? (
                    <Box
                        display="flex"
                        justifyContent="center"
                        alignItems="center"
                        height="400px"
                    >
                        <CircularProgress/>
                    </Box>
                ) : (
                    <PageContent>
                        <Stack spacing={ 5 }>
                            {/* TideInfo with transition */ }
                            <TideInfoContainer className={ !displayStation ? "hidden" : "" }>
                                { displayStation && (
                                    <Box>
                                        <Typography variant="h6" gutterBottom>
                                            { displayStation.name }
                                            { displayStation.state && ` (${ displayStation.state })` }
                                        </Typography>
                                        <TideProvider>
                                            <TideInfo
                                                stationId={ displayStation.id }
                                                timeZoneOffsetSeconds={ displayStation.timeZoneOffset }
                                                latitude={ displayStation.latitude }
                                            />
                                        </TideProvider>
                                    </Box>
                                ) }
                            </TideInfoContainer>

                            <Stack direction={ "column" } spacing={ 2 }>
                                {/* Title and location button */ }
                                <Stack direction="row" spacing={ 2 } alignItems="center">
                                    <Typography variant="h5" component="h1">
                                        Tide Stations
                                    </Typography>
                                    <LocationButton
                                        onClick={ getLocationAndStations }
                                        loading={ locationLoading }
                                    />
                                </Stack>

                                <PlaceSearch onChoose={ handlePlaceChoice } isReplaced={ placeReplaced }/>

                                { !loading && location && (
                                    <MapContainer>
                                        <Map
                                            isLoading={ loading }
                                            userLocation={ location }
                                            stations={ stations }
                                            selectedStationId={ selectedStationId }
                                            onLocationSelect={ handleMapClick }
                                            onStationSelect={ handleStationSelect }
                                        />
                                    </MapContainer>
                                ) }

                                <GaugePanel
                                    links={ gaugeLinks }
                                    picked={ pickedStation }
                                    onClearPick={ clearPick }
                                />
                            </Stack>
                        </Stack>
                    </PageContent>
                ) }
            </Stack>
        </Container>
    );
}
