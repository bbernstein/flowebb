import { useEffect, useRef, useState } from 'react';
import { Box, Card, CardContent, Chip, CircularProgress, Typography } from '@mui/material';
import { styled } from '@mui/material/styles';
import TideChart from "@/components/TideChart";
import { useTideContext } from '@/context/TideContext';
import { buildOffsetLookup, getStationDayBounds } from '@/utils/dateTime';

type TideInfoProps = {
    stationId: string;
    timeZoneOffsetSeconds: number;
    /** Station latitude; a negative value draws southern-hemisphere moons. */
    latitude?: number;
};

const StyledCard = styled(Card)(({ theme }) => ({
    backgroundColor: theme.palette.mode === 'dark'
        ? theme.palette.background.paper
        : theme.palette.grey[50],
}));

export function TideInfo({ stationId, timeZoneOffsetSeconds, latitude }: TideInfoProps) {
    const { tideData: contextData, error, fetchTideData } = useTideContext();
    // The context keeps the previous station's data while a new station
    // loads; show it only for this station (same-station refreshes keep the card).
    const tideData = contextData?.nearestStation === stationId ? contextData : null;
    const [dataFetched, setDataFetched] = useState(false);

    useEffect(() => {
        setDataFetched(false); // Reset dataFetched when stationId changes
    }, [stationId]);

    useEffect(() => {
        if (stationId && timeZoneOffsetSeconds !== undefined && !dataFetched) {
            const { startDateTime, endDateTime } = getStationDayBounds(
                Date.now(),
                timeZoneOffsetSeconds
            );
            fetchTideData(stationId, startDateTime, endDateTime);
            setDataFetched(true);
        }
    }, [stationId, fetchTideData, timeZoneOffsetSeconds, dataFetched]);

    const lastTickRef = useRef<number>(Date.now());
    // The timer reads the latest data through a ref, so a data update does
    // not tear down and recreate the interval.
    const tideDataRef = useRef(tideData);
    tideDataRef.current = tideData;
    useEffect(() => {
        // Check every minute whether we crossed a 6-hour boundary (browser hours) and refresh
        const timer = setInterval(() => {
            const now = Date.now();
            const oldHour = new Date(lastTickRef.current).getHours();
            const newHour = new Date(now).getHours();
            lastTickRef.current = now;
            const latest = tideDataRef.current;

            if (Math.floor(oldHour / 6) !== Math.floor(newHour / 6) && latest?.nearestStation) {
                const offsetAt = buildOffsetLookup(
                    [...(latest.predictions ?? []), ...(latest.extremes ?? [])],
                    latest.timeZoneOffsetSeconds
                );
                const { startDateTime, endDateTime } = getStationDayBounds(now, offsetAt(now));
                fetchTideData(latest.nearestStation, startDateTime, endDateTime);
            }
        }, 60000);

        return () => clearInterval(timer);
    }, [fetchTideData]);

    if (error && !tideData) {
        return (
            <StyledCard variant="outlined">
                <CardContent>
                    <Box display="flex" alignItems="center" gap={1}>
                        <Typography color="error" variant="body1">{ error }</Typography>
                    </Box>
                </CardContent>
            </StyledCard>
        );
    }

    if (!tideData) {
        return <Box display="flex" justifyContent="center" p={ 3 }><CircularProgress/></Box>;
    }

    return (
        <StyledCard variant="outlined">
            <CardContent>
                <Box display="flex" justifyContent="space-between" alignItems="flex-start" mb={ 2 }>
                    <Box>
                        <Typography variant="h6">Current Tide Status</Typography>
                        <Typography variant="body2" color="text.secondary">
                            { tideData.localTime }
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                            Station ID: { tideData.nearestStation }
                        </Typography>
                    </Box>
                </Box>

                <Box display="flex" justifyContent="space-between" alignItems="flex-start" mb={ 2 }>
                    <Typography variant="body2" color="text.secondary">Current</Typography>
                    <Typography variant="subtitle1">
                        { tideData.waterLevel.toFixed(2) } ft
                    </Typography>
                    <Chip
                        label={ tideData.tideType }
                        size="small"
                        color="primary"
                        variant="outlined"
                    />
                </Box>

                <Box mt={ 3 }>
                    <TideChart latitude={ latitude }/>
                </Box>
            </CardContent>
        </StyledCard>
    );
}

export default TideInfo;
