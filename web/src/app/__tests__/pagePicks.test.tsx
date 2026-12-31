import React from "react";
import { webcrypto } from "crypto";
import { TextEncoder } from "util";
import { ApolloClient, ApolloLink, ApolloProvider, FetchResult, InMemoryCache, Observable } from "@apollo/client";
import { act, fireEvent, render, screen } from "@testing-library/react";
import Home from "../page";
import { StationProvider } from "@/context/StationContext";
import { locationStorage, stationStorage } from "@/utils/storage";
import { searchPlaces } from "@/utils/placeSearch";
import { GEOLOCATION_FALLBACK_MS } from "@/utils/initialLocation";

// Picks that overlap. The real StationProvider and Apollo client are used,
// because both have their own idea of the latest stations.
jest.mock("next/dynamic", () => () => {
    const MockMap = (props: {
        userLocation: { lat: number; lon: number };
        stations: { id: string; name: string }[];
        selectedStationId: string | null;
        onLocationSelect: (lat: number, lon: number) => void;
        onStationSelect: (stationId: string) => void;
    }) => (
        <div data-testid="map" data-lat={ props.userLocation.lat } data-selected={ props.selectedStationId ?? "" }>
            <button onClick={ () => props.onLocationSelect(10, -70) }>tap 10</button>
            <button onClick={ () => props.onLocationSelect(20, -70) }>tap 20</button>
            { props.stations.map(({ id, name }) => (
                <button key={ id } onClick={ () => props.onStationSelect(id) }>{ `pin ${ name }` }</button>
            )) }
        </div>
    );
    return MockMap;
});

jest.mock("next/image", () => ({
    __esModule: true,
    default: (props: { alt: string }) => <span>{ props.alt }</span>,
}));

jest.mock("@/components/TideInfo", () => ({
    TideInfo: ({ stationId }: { stationId: string }) => <div data-testid="tide-info">{ stationId }</div>,
}));

jest.mock("@/context/TideContext", () => ({
    TideProvider: ({ children }: { children: React.ReactNode }) => <>{ children }</>,
}));

jest.mock("@/utils/storage", () => ({
    locationStorage: { get: jest.fn(), set: jest.fn() },
    stationStorage: { get: jest.fn(), set: jest.fn() },
}));

jest.mock("@/utils/placeSearch", () => ({ searchPlaces: jest.fn() }));

const KITCHEN = { secret: "AAECAwQFBgcICQoLDA0ODw", label: "Kitchen" };

const station = (id: string, name: string) => ({
    __typename: "Station", id, name, state: "MA", region: null, distance: 2, latitude: 1, longitude: 1,
    source: "NOAA", capabilities: ["WATER_LEVEL"], timeZoneOffset: -18000,
});
const FIRST = [station("1", "First"), station("2", "Second")];
const TEN = [station("10", "Ten")];
const TWENTY = [station("20", "Twenty")];

// Station lookups waiting for an answer, by latitude.
let lookups: Record<number, { answer: (stations: unknown[]) => void; fail: () => void }>;

function renderPage() {
    const link = new ApolloLink((operation) => new Observable<FetchResult>((observer) => {
        if (operation.operationName === "GetDeviceSettings") {
            observer.next({ data: { deviceSettings: null } });
            observer.complete();
            return;
        }
        lookups[operation.variables.lat] = {
            answer: (stations) => {
                observer.next({ data: { stations } });
                observer.complete();
            },
            fail: () => observer.error(new Error("down")),
        };
    }));
    const client = new ApolloClient({ link, cache: new InMemoryCache() });
    return render(<ApolloProvider client={ client }><StationProvider><Home/></StationProvider></ApolloProvider>);
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
const press = async (name: string | RegExp) => {
    fireEvent.click(screen.getByRole("button", { name }));
    await settle();
};
const answer = async (lat: number, stations: unknown[]) => {
    lookups[lat].answer(stations);
    await settle();
};
const fail = async (lat: number) => {
    lookups[lat].fail();
    await settle();
};

type Success = (position: { coords: { latitude: number; longitude: number } }) => unknown;
let geolocation: { ok: Success; fail: () => void }[];
const locate = async (index: number, latitude: number) => {
    // Not returned to act, which would wait for the lookup that follows.
    act(() => void geolocation[index].ok({ coords: { latitude, longitude: -70 } }));
    await settle();
};

async function openPage() {
    renderPage();
    await settle();
    await answer(1, FIRST);
}

const expectShown = (lat: number, id: string) => {
    expect(screen.getByTestId("map")).toHaveAttribute("data-lat", String(lat));
    expect(screen.getByTestId("map")).toHaveAttribute("data-selected", id);
    expect(screen.getByTestId("tide-info")).toHaveTextContent(id);
    expect(screen.queryByText("Failed to load stations")).not.toBeInTheDocument();
};

beforeAll(() => {
    // jsdom has neither of these.
    Object.defineProperty(globalThis.crypto, "subtle", { configurable: true, value: webcrypto.subtle });
    Object.defineProperty(globalThis, "TextEncoder", { configurable: true, value: TextEncoder });
});

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "error").mockImplementation(() => {});
    localStorage.clear();
    localStorage.setItem("gauges", JSON.stringify([KITCHEN]));
    window.history.replaceState(null, "", "/");
    lookups = {};
    geolocation = [];
    Object.defineProperty(navigator, "geolocation", {
        configurable: true,
        value: { getCurrentPosition: (ok: Success, failed: () => void) => geolocation.push({ ok, fail: failed }) },
    });
    (locationStorage.get as jest.Mock).mockReturnValue({ lat: 1, lon: -70 });
    (stationStorage.get as jest.Mock).mockReturnValue(null);
});

afterEach(() => {
    jest.useRealTimers();
    (console.error as jest.Mock).mockRestore();
});

describe("Home, when picks overlap", () => {
    it("ignores a map tap that answers after a newer one", async () => {
        await openPage();
        await press("tap 10");
        await press("tap 20");
        await answer(20, TWENTY);
        await answer(10, TEN);
        expectShown(20, "20");
        expect(screen.getByText("Station to send: Twenty, MA")).toBeInTheDocument();
        expect(locationStorage.set).not.toHaveBeenCalledWith({ lat: 10, lon: -70 });
    });

    it("keeps a pin tapped while a map tap is looked up, and its pins", async () => {
        await openPage();
        await press("tap 10");
        await press("pin Second");
        await answer(10, TEN);
        expectShown(1, "2");
        expect(screen.getByRole("button", { name: "pin First" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "pin Ten" })).not.toBeInTheDocument();
        expect(screen.getByText("Station to send: Second, MA")).toBeInTheDocument();
    });

    it("shows no error for a lookup that fails after a newer pick", async () => {
        await openPage();
        await press("tap 10");
        await press("pin Second");
        await fail(10);
        expectShown(1, "2");
    });

    it("drops a position that arrives after a pin tap, and stops the spinner at once", async () => {
        await openPage();
        await press(/use my location/i);
        expect(screen.getByRole("button", { name: /getting location/i })).toBeDisabled();
        await press("pin Second");
        expect(screen.getByRole("button", { name: /use my location/i })).toBeEnabled();
        await locate(0, 10);
        expect(lookups[10]).toBeUndefined();
        expectShown(1, "2");
        expect(screen.getByText("Station to send: Second, MA")).toBeInTheDocument();
    });

    it("drops a location lookup that answers after a pin tap", async () => {
        await openPage();
        await press(/use my location/i);
        await locate(0, 10);
        await press("pin Second");
        await answer(10, TEN);
        expectShown(1, "2");
        expect(screen.getByRole("button", { name: /use my location/i })).toBeEnabled();
    });

    it("shows no error for a refused position after a newer pick, and leaves a newer spinner alone", async () => {
        await openPage();
        await press(/use my location/i);
        await press("pin Second");
        await press(/use my location/i);
        act(() => geolocation[0].fail());
        expect(screen.queryByText("Unable to retrieve your location")).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: /getting location/i })).toBeInTheDocument();
        await locate(1, 20);
        await answer(20, TWENTY);
        expectShown(20, "20");
        expect(screen.getByRole("button", { name: /use my location/i })).toBeEnabled();
    });

    it.each(["answers", "fails"])("keeps a pin tapped before a late first location %s", async (outcome) => {
        (locationStorage.get as jest.Mock).mockReturnValue(null);
        jest.useFakeTimers();
        renderPage();
        act(() => {
            jest.advanceTimersByTime(GEOLOCATION_FALLBACK_MS);
        });
        jest.useRealTimers();
        await settle();
        await answer(Number(Object.keys(lookups)[0]), FIRST);
        await locate(0, 10);
        await press("pin Second");
        await (outcome === "answers" ? answer(10, TEN) : fail(10));
        expectShown(10, "2");
    });

    it("counts a lookup that was running when the first gauge was linked", async () => {
        localStorage.clear();
        await openPage();
        await press("tap 10");
        act(() => {
            window.history.replaceState(null, "", `/#d=${ KITCHEN.secret }`);
            window.dispatchEvent(new Event("hashchange"));
        });
        await settle();
        expect(screen.getByText("Pick a station on the map")).toBeInTheDocument();
        await answer(10, TEN);
        expect(screen.getByText("Station to send: Ten, MA")).toBeInTheDocument();
    });

    it("counts such a lookup only for the first gauge linked, not one switched to after it", async () => {
        localStorage.clear();
        await openPage();
        await press("tap 10");
        for (const secret of [KITCHEN.secret, "EBESExQVFhcYGRobHB0eHw"]) {
            act(() => {
                window.history.replaceState(null, "", `/#d=${ secret }`);
                window.dispatchEvent(new Event("hashchange"));
            });
            await settle();
        }
        await answer(10, TEN);
        expectShown(10, "10");
        expect(screen.getByText("Pick a station on the map")).toBeInTheDocument();
    });

    describe("with place search", () => {
        const NEAREST = "Nearest station: Ten (1.2 mi away)";
        const search = async () => {
            fireEvent.change(screen.getByLabelText("Search a town or place"), { target: { value: "ten" } });
            await press("Search");
        };

        beforeEach(() => {
            (searchPlaces as jest.Mock).mockReset().mockResolvedValue([{ label: "Tenville", lat: 10, lon: -70 }]);
        });

        it("does what a map tap does with the place chosen, and nothing before that", async () => {
            await openPage();
            await search();
            expectShown(1, "1");
            expect(screen.getByText("Pick a station on the map")).toBeInTheDocument();
            await press("Tenville");
            await answer(10, TEN);
            expectShown(10, "10");
            expect(screen.getByText(NEAREST)).toBeInTheDocument();
            expect(screen.getByText("Station to send: Ten, MA")).toBeInTheDocument();
            expect(locationStorage.set).toHaveBeenCalledWith({ lat: 10, lon: -70 });
        });

        it.each(["tap 20", "pin Boston", /use my location/i])("stops showing the distance after %s", async (pick) => {
            await openPage();
            await search();
            await press("Tenville");
            await answer(10, [...TEN, station("11", "Boston")]);
            expect(screen.getByText(NEAREST)).toBeInTheDocument();
            await press(pick);
            expect(screen.queryByText(NEAREST)).not.toBeInTheDocument();

            await search();
            await press("Tenville");
            await answer(10, TEN);
            expect(screen.getByText(NEAREST)).toBeInTheDocument();
        });

        it("gives way to a newer pick", async () => {
            await openPage();
            await search();
            await press("Tenville");
            await press("pin Second");
            await answer(10, TEN);
            expectShown(1, "2");
            expect(screen.queryByText(NEAREST)).not.toBeInTheDocument();
            expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
        });

        it("stops its spinner when a map tap takes over, even if its own lookup never answers", async () => {
            await openPage();
            await search();
            await press("Tenville");
            expect(screen.getByRole("progressbar", { name: "Searching" })).toBeInTheDocument();
            await press("tap 20");
            await answer(20, TWENTY);
            expectShown(20, "20");
            expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
            expect(screen.queryByText(/^Nearest station/)).not.toBeInTheDocument();
        });

        it("replaces an older pick", async () => {
            await openPage();
            await press("tap 20");
            await search();
            await press("Tenville");
            await answer(10, TEN);
            await answer(20, TWENTY);
            expectShown(10, "10");
        });

        it("is not a pick for a gauge selected afterwards", async () => {
            localStorage.setItem("gauges", JSON.stringify([
                KITCHEN, { secret: "EBESExQVFhcYGRobHB0eHw", label: "Office" },
            ]));
            await openPage();
            await search();
            await press("Tenville");
            fireEvent.change(screen.getByLabelText("Tide gauge"), { target: { value: "0" } });
            await settle();
            await answer(10, TEN);
            expectShown(10, "10");
            expect(screen.getByText("Pick a station on the map")).toBeInTheDocument();
        });

        it("leaves the map working when the search fails or never answers", async () => {
            await openPage();
            (searchPlaces as jest.Mock).mockRejectedValueOnce(new Error("down"));
            await search();
            expect(screen.getByText("Place search isn't available right now. You can still use the map."))
                .toBeInTheDocument();
            (searchPlaces as jest.Mock).mockReturnValueOnce(new Promise(() => {}));
            await search();
            await press("tap 20");
            await answer(20, TWENTY);
            expectShown(20, "20");
        });
    });
});
