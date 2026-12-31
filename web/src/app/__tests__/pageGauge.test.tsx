import React from "react";
import { webcrypto } from "crypto";
import { TextEncoder } from "util";
import { MockedProvider } from "@apollo/client/testing";
import { act, fireEvent, render, screen } from "@testing-library/react";
import Home from "../page";
import { useStationContext } from "@/context/StationContext";
import { DEVICE_SETTINGS_QUERY, SET_DEVICE_SETTINGS_MUTATION } from "@/context/deviceSettings";
import { locationStorage, stationStorage } from "@/utils/storage";
import { Station } from "@/types";

// The page with the real useGaugeLinks and GaugePanel. Other mocks are as in page.test.tsx.
jest.mock("next/dynamic", () => () => {
    const MockMap = (props: {
        onLocationSelect: (lat: number, lon: number) => void;
        onStationSelect: (stationId: string) => void;
    }) => (
        <div data-testid="map">
            <button onClick={ () => props.onLocationSelect(32.7, -117.2) }>map click</button>
            <button onClick={ () => props.onStationSelect("9446484") }>pin click</button>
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

jest.mock("@/context/StationContext", () => ({
    useStationContext: jest.fn(),
}));

jest.mock("@/utils/storage", () => ({
    locationStorage: { get: jest.fn(), set: jest.fn() },
    stationStorage: { get: jest.fn(), set: jest.fn() },
}));

const KITCHEN = { secret: "AAECAwQFBgcICQoLDA0ODw", label: "Kitchen" };
const OFFICE = { secret: "EBESExQVFhcYGRobHB0eHw", label: "Office" };
const seattle = { id: "9447130", name: "Seattle", state: "WA", timeZoneOffset: -28800 } as unknown as Station;
const tacoma = { id: "9446484", name: "Tacoma", state: "WA", timeZoneOffset: -28800 } as unknown as Station;

const fetchStations = jest.fn();
const sent = jest.fn();

const mocks = [
    {
        request: { query: DEVICE_SETTINGS_QUERY },
        variableMatcher: () => true,
        maxUsageCount: Number.POSITIVE_INFINITY,
        result: { data: { deviceSettings: null } },
    },
    {
        request: { query: SET_DEVICE_SETTINGS_MUTATION },
        variableMatcher: (variables: unknown) => {
            sent(variables);
            return true;
        },
        error: new Error("not expected"),
    },
];

const renderPage = () => render(<MockedProvider mocks={ mocks }><Home/></MockedProvider>);
const press = (name: string | RegExp) =>
    act(async () => {
        fireEvent.click(screen.getByRole("button", { name }));
    });
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));

beforeAll(() => {
    // jsdom has neither of these.
    Object.defineProperty(globalThis.crypto, "subtle", { configurable: true, value: webcrypto.subtle });
    Object.defineProperty(globalThis, "TextEncoder", { configurable: true, value: TextEncoder });
});

beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    window.history.replaceState(null, "", "/");
    (locationStorage.get as jest.Mock).mockReturnValue({ lat: 47.6, lon: -122.3 });
    (stationStorage.get as jest.Mock).mockReturnValue(null);
    fetchStations.mockReset().mockResolvedValue([seattle, tacoma]);
    (useStationContext as jest.Mock).mockReturnValue({
        stations: [seattle, tacoma], loading: false, error: null, fetchStations,
    });
});

describe("Home with a tide gauge", () => {
    it("has no gauge panel without a gauge", async () => {
        renderPage();
        await screen.findByTestId("map");
        expect(screen.queryByRole("region", { name: "Tide gauge settings" })).not.toBeInTheDocument();
    });

    it("shows the notice while the map is still loading", async () => {
        window.history.replaceState(null, "", `/#d=${ KITCHEN.secret }`);
        fetchStations.mockReturnValue(new Promise(() => {}));
        renderPage();
        expect(screen.getByRole("progressbar")).toBeInTheDocument();
        expect(screen.getByRole("alert")).toHaveTextContent("Your gauge is linked");
        await settle();
    });

    it("does not count the station chosen at first load as a pick", async () => {
        localStorage.setItem("gauges", JSON.stringify([KITCHEN]));
        renderPage();
        expect(await screen.findByText("Nothing sent yet")).toBeInTheDocument();
        expect(screen.getByTestId("tide-info")).toHaveTextContent(seattle.id);
        expect(screen.getByText("Pick a station on the map")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Send to gauge" })).toBeDisabled();
    });

    it.each([
        ["a map click", "map click", "Seattle, WA"],
        ["a pin", "pin click", "Tacoma, WA"],
        ["Use My Location", /use my location/i, "Seattle, WA"],
    ])("counts %s as a pick, and sends nothing", async (_name, button, station) => {
        Object.defineProperty(navigator, "geolocation", {
            configurable: true,
            value: {
                getCurrentPosition: (ok: (position: unknown) => void) =>
                    ok({ coords: { latitude: 47.6, longitude: -122.3 } }),
            },
        });
        localStorage.setItem("gauges", JSON.stringify([KITCHEN]));
        renderPage();
        await screen.findByText("Nothing sent yet");
        await press(button);
        expect(screen.getByText(`Station to send: ${ station }`)).toBeInTheDocument();
        await settle();
        expect(screen.getByRole("button", { name: "Send to gauge" })).toBeEnabled();
        expect(sent).not.toHaveBeenCalled();
    });

    it("forgets the pick when a map click finds no station", async () => {
        localStorage.setItem("gauges", JSON.stringify([KITCHEN]));
        renderPage();
        await screen.findByText("Nothing sent yet");
        await press("pin click");
        fetchStations.mockResolvedValue([]);
        await press("map click");
        expect(screen.getByText("Pick a station on the map")).toBeInTheDocument();
    });

    it("drops the pick when another gauge is chosen, even one still being looked up", async () => {
        localStorage.setItem("gauges", JSON.stringify([KITCHEN, OFFICE]));
        renderPage();
        await screen.findByText("Nothing sent yet");
        await press("pin click");
        expect(screen.getByText("Station to send: Tacoma, WA")).toBeInTheDocument();

        let answer: (stations: Station[]) => void = () => {};
        fetchStations.mockReturnValue(new Promise((resolve) => {
            answer = resolve;
        }));
        await press("map click");
        fireEvent.change(screen.getByLabelText("Tide gauge"), { target: { value: "1" } });
        await screen.findByText("Pick a station on the map");
        await act(async () => answer([seattle]));
        expect(screen.getByText("Pick a station on the map")).toBeInTheDocument();
        expect(screen.getByTestId("tide-info")).toHaveTextContent(seattle.id);
    });
});
