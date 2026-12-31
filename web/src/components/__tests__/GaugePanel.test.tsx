import { ComponentProps } from 'react';
import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import { InMemoryCache } from '@apollo/client';
import { MockedProvider, MockedResponse } from '@apollo/client/testing';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { GraphQLError } from 'graphql';
import GaugePanel from '../GaugePanel';
import {
    DEVICE_SETTINGS_QUERY,
    DeviceSettings,
    SET_DEVICE_SETTINGS_MUTATION,
} from '@/context/deviceSettings';

const KITCHEN = { secret: 'AAECAwQFBgcICQoLDA0ODw', label: 'Kitchen' };
const OFFICE = { secret: 'EBESExQVFhcYGRobHB0eHw', label: 'Office' };
const KITCHEN_KEY = '5d2611d5a4dd2b40b277dfdb5ecf5b49';
const CHATHAM = { id: '8447435', name: 'Chatham', state: 'MA' };
const SENT = 'Sent. Your gauge checks once an hour while it is online. '
    + 'To change it now, unplug it and plug it back in.';

const boston: DeviceSettings = {
    version: 'v1',
    // No zone, so that it reads the same in any time zone the tests run in.
    updatedAt: '2026-12-30T10:12:00',
    screens: ['tide', 'moon'],
    intervalSeconds: 60,
    station: { id: '8443970', name: 'Boston', state: 'MA' },
};
const chatham: DeviceSettings = {
    ...boston,
    version: 'v2',
    updatedAt: '2026-12-31T09:05:00',
    station: CHATHAM,
};

type Props = ComponentProps<typeof GaugePanel>;

const typed = (settings: DeviceSettings | null) => settings && {
    __typename: 'DeviceSettings',
    ...settings,
    station: { __typename: 'DeviceStation', ...settings.station },
};
const stored = (settings: DeviceSettings | null, key = KITCHEN_KEY): MockedResponse => ({
    request: { query: DEVICE_SETTINGS_QUERY, variables: { key } },
    result: { data: { deviceSettings: typed(settings) } },
});
/** Accepts any variables; `sent` records them. */
const saving = (sent: jest.Mock, settings: DeviceSettings, delay = 0): MockedResponse => ({
    request: { query: SET_DEVICE_SETTINGS_MUTATION },
    variableMatcher: (variables) => {
        sent(variables);
        return true;
    },
    result: { data: { setDeviceSettings: typed(settings) } },
    delay,
});

let keyOf: (secret: string) => Promise<string>;

function linksFor(gauges = [KITCHEN], selected: Props['links']['selected'] = gauges[0] ?? null): Props['links'] {
    return { gauges, selected, notice: null, select: jest.fn(), rename: jest.fn(), remove: jest.fn() };
}

function setup(mocks: MockedResponse[], overrides: Partial<Props> = {}) {
    let props: Props = { links: linksFor(), picked: null, onClearPick: jest.fn(), ...overrides };
    // One cache and one provider for the test, as in the app.
    const cache = new InMemoryCache();
    const tree = () => (
        <MockedProvider mocks={mocks} cache={cache}><GaugePanel {...props}/></MockedProvider>
    );
    const view = render(tree());
    const update = (changes: Partial<Props>) => {
        props = { ...props, ...changes };
        view.rerender(tree());
    };
    return { ...view, update, props: () => props };
}

const sendButton = () => screen.getByRole('button', { name: /send to gauge|sending/i });
const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
const settle = (ms = 40) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

beforeAll(async () => {
    // jsdom has neither of these.
    Object.defineProperty(globalThis.crypto, 'subtle', { configurable: true, value: webcrypto.subtle });
    Object.defineProperty(globalThis, 'TextEncoder', { configurable: true, value: TextEncoder });
    keyOf = (await import('@/utils/gaugeLink')).deviceKey;
});

afterEach(() => {
    jest.restoreAllMocks();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
});

describe('GaugePanel', () => {
    it('renders nothing, and needs no Apollo provider, without a gauge', () => {
        const { container } = render(
            <GaugePanel links={linksFor([])} picked={null} onClearPick={jest.fn()}/>
        );
        expect(container).toBeEmptyDOMElement();
    });

    describe('what was last sent', () => {
        it('starts from the gauge\'s own defaults when nothing is stored', async () => {
            setup([stored(null)]);
            expect(await screen.findByText('Nothing sent yet')).toBeInTheDocument();
            expect(screen.getByRole('checkbox', { name: 'Tide chart' })).toBeChecked();
            expect(screen.getByRole('checkbox', { name: 'Moon' })).toBeChecked();
            expect(screen.getByLabelText('Change every')).toHaveDisplayValue('30 seconds');
            expect(screen.getByText('Pick a station on the map')).toBeInTheDocument();
            expect(sendButton()).toBeDisabled();
        });

        it('fills in what is stored, and can send it again without a pick', async () => {
            setup([stored(boston)]);
            expect(await screen.findByText('Last sent: Boston, MA (Dec 30, 10:12 AM)')).toBeInTheDocument();
            expect(screen.getByText('Station to send: Boston, MA')).toBeInTheDocument();
            expect(screen.getByLabelText('Change every')).toHaveDisplayValue('1 minute');
            expect(sendButton()).toBeEnabled();
        });

        it('fills in a single stored screen, without an interval', async () => {
            setup([stored({ ...boston, screens: ['moon'] })]);
            await screen.findByText(/^Last sent/);
            expect(screen.getByRole('checkbox', { name: 'Tide chart' })).not.toBeChecked();
            expect(screen.getByRole('checkbox', { name: 'Moon' })).toBeChecked();
            expect(screen.queryByLabelText('Change every')).not.toBeInTheDocument();
        });

        it('leaves out an empty state', async () => {
            setup([stored({ ...boston, station: { id: '1', name: 'Apia', state: '' } })]);
            expect(await screen.findByText('Station to send: Apia')).toBeInTheDocument();
        });

        it.each<[string, Partial<MockedResponse>]>([
            ['the network fails', { result: undefined, error: new Error('down') }],
            ['the API reports a storage failure', {
                result: {
                    data: { deviceSettings: null },
                    errors: [new GraphQLError('device settings are unavailable')],
                },
            }],
        ])('says so when %s, and tries again', async (_name, failure) => {
            setup([{ ...stored(null), ...failure }, stored(boston)], { picked: CHATHAM });
            expect(await screen.findByText("Couldn't load what was last sent.")).toBeInTheDocument();
            expect(screen.queryByText('Nothing sent yet')).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: 'Send to gauge' })).not.toBeInTheDocument();

            fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
            expect(await screen.findByText(/^Last sent: Boston, MA/)).toBeInTheDocument();
            expect(screen.queryByText("Couldn't load what was last sent.")).not.toBeInTheDocument();
        });
    });

    describe('settings the site does not know', () => {
        it('sends the interval it shows', async () => {
            const sent = jest.fn();
            setup([stored({ ...boston, intervalSeconds: 45 }), saving(sent, boston)]);
            await screen.findByText(/^Last sent/);
            expect(screen.getByLabelText('Change every')).toHaveDisplayValue('30 seconds');
            fireEvent.click(sendButton());
            await screen.findByText(SENT);
            expect(sent.mock.calls[0][0].settings.intervalSeconds).toBe(30);
        });
    });

    it('keeps keyboard focus in the panel after Try again', async () => {
        setup([{ ...stored(null), result: undefined, error: new Error('down') }, stored(boston)]);
        const button = await screen.findByRole('button', { name: 'Try again' });
        button.focus();
        fireEvent.click(button);
        const panel = screen.getByRole('region', { name: 'Tide gauge settings' });
        expect(panel).toHaveFocus();
        await screen.findByText(/^Last sent/);
        expect(panel).toHaveFocus();
    });

    describe('sending', () => {
        it('sends a picked station only when the button is pressed', async () => {
            const sent = jest.fn();
            const { update, props } = setup([stored(boston), saving(sent, chatham)]);
            await screen.findByText(/^Last sent/);

            update({ picked: CHATHAM });
            expect(screen.getByText('Station to send: Chatham, MA')).toBeInTheDocument();
            await settle();
            expect(sent).not.toHaveBeenCalled();

            fireEvent.click(sendButton());
            expect(await screen.findByText('Last sent: Chatham, MA (Dec 31, 9:05 AM)')).toBeInTheDocument();
            expect(sent).toHaveBeenCalledTimes(1);
            expect(sent).toHaveBeenCalledWith({
                secret: KITCHEN.secret,
                settings: { stationId: CHATHAM.id, screens: ['tide', 'moon'], intervalSeconds: 60 },
            });
            expect(props().onClearPick).toHaveBeenCalledTimes(1);
            update({ picked: null });
            expect(screen.getByText(SENT)).toBeInTheDocument();
            expect(screen.getByText('Station to send: Chatham, MA')).toBeInTheDocument();
        });

        it('sends the chosen screens and interval', async () => {
            const sent = jest.fn();
            setup([stored(null), saving(sent, { ...chatham, screens: ['moon'], intervalSeconds: 300 })], {
                picked: CHATHAM,
            });
            await screen.findByText('Nothing sent yet');
            const interval = screen.getByLabelText('Change every');
            expect(within(interval).getAllByRole('option').map((option) => option.textContent))
                .toEqual(['10 seconds', '30 seconds', '1 minute', '5 minutes']);
            fireEvent.change(interval, { target: { value: '300' } });
            tick('Tide chart');
            fireEvent.click(sendButton());
            await screen.findByText(/^Last sent/);
            expect(sent).toHaveBeenCalledWith({
                secret: KITCHEN.secret,
                settings: { stationId: CHATHAM.id, screens: ['moon'], intervalSeconds: 300 },
            });
        });

        it('sends the screens in the same order however they were ticked', async () => {
            const sent = jest.fn();
            setup([stored(boston), saving(sent, boston)]);
            await screen.findByText(/^Last sent/);
            tick('Tide chart');
            tick('Tide chart');
            fireEvent.click(sendButton());
            await screen.findByText(SENT);
            expect(sent.mock.calls[0][0].settings.screens).toEqual(['tide', 'moon']);
        });

        it('cannot send without a screen', async () => {
            setup([stored(boston)]);
            await screen.findByText(/^Last sent/);
            tick('Tide chart');
            tick('Moon');
            expect(sendButton()).toBeDisabled();
        });

        it('stops saying it was sent once something changes', async () => {
            setup([stored(boston), saving(jest.fn(), boston)]);
            await screen.findByText(/^Last sent/);
            fireEvent.click(sendButton());
            await screen.findByText(SENT);
            tick('Moon');
            expect(screen.queryByText(SENT)).not.toBeInTheDocument();
        });

        it('keeps the pick when sending fails', async () => {
            const { props } = setup([
                stored(boston),
                { request: { query: SET_DEVICE_SETTINGS_MUTATION }, variableMatcher: () => true, error: new Error('down') },
            ], { picked: CHATHAM });
            await screen.findByText(/^Last sent/);
            fireEvent.click(sendButton());
            expect(await screen.findByText("Couldn't send. Try again.")).toBeInTheDocument();
            expect(props().onClearPick).not.toHaveBeenCalled();
            expect(screen.getByText('Station to send: Chatham, MA')).toBeInTheDocument();
            expect(screen.getByText(/^Last sent: Boston/)).toBeInTheDocument();
            expect(sendButton()).toBeEnabled();
        });

        it('keeps a station picked while an earlier one is being sent', async () => {
            const { update, props } = setup([stored(boston), saving(jest.fn(), chatham, 20)], { picked: CHATHAM });
            await screen.findByText(/^Last sent/);
            fireEvent.click(sendButton());
            expect(sendButton()).toBeDisabled();
            update({ picked: { id: '9447130', name: 'Seattle', state: 'WA' } });
            await screen.findByText(/^Last sent: Chatham/);
            expect(props().onClearPick).not.toHaveBeenCalled();
            expect(screen.getByText('Station to send: Seattle, WA')).toBeInTheDocument();
            expect(screen.queryByText(SENT)).not.toBeInTheDocument();
        });
    });

    describe('picking again around a send', () => {
        const SEATTLE = { id: '9447130', name: 'Seattle', state: 'WA' };
        const failing: MockedResponse = {
            request: { query: SET_DEVICE_SETTINGS_MUTATION },
            variableMatcher: () => true,
            error: new Error('down'),
        };

        it('stops saying that sending failed once another station is picked', async () => {
            const { update } = setup([stored(boston), failing], { picked: CHATHAM });
            await screen.findByText(/^Last sent/);
            fireEvent.click(sendButton());
            await screen.findByText("Couldn't send. Try again.");
            update({ picked: SEATTLE });
            expect(screen.queryByText("Couldn't send. Try again.")).not.toBeInTheDocument();
        });

        it('does not blame a newer pick for a send that failed', async () => {
            const { update } = setup([stored(boston), { ...failing, delay: 20 }], { picked: CHATHAM });
            await screen.findByText(/^Last sent/);
            fireEvent.click(sendButton());
            update({ picked: SEATTLE });
            await waitFor(() => expect(sendButton()).toBeEnabled());
            expect(screen.queryByText("Couldn't send. Try again.")).not.toBeInTheDocument();
            expect(screen.getByText('Station to send: Seattle, WA')).toBeInTheDocument();
        });

        it('counts the same station picked again during a send as sent', async () => {
            const { update, props } = setup([stored(boston), saving(jest.fn(), chatham, 20)], { picked: CHATHAM });
            await screen.findByText(/^Last sent/);
            fireEvent.click(sendButton());
            update({ picked: { ...CHATHAM } });
            await screen.findByText(/^Last sent: Chatham/);
            expect(props().onClearPick).toHaveBeenCalledTimes(1);
        });
    });

    describe('switching away and back during a save', () => {
        const both = [KITCHEN, OFFICE];

        it('waits for the save before loading, and keeps the other gauge out of it', async () => {
            // What the server has stored for the kitchen gauge.
            let current = boston;
            const query = jest.fn(() => ({ data: { deviceSettings: typed(current) } }));
            const kitchen: MockedResponse = { ...stored(null), result: query, maxUsageCount: 5 };
            const save: MockedResponse = {
                ...saving(jest.fn(), chatham, 80),
                result: () => {
                    current = chatham;
                    return { data: { setDeviceSettings: typed(chatham) } };
                },
            };
            const { update } = setup([kitchen, save, stored(null, await keyOf(OFFICE.secret))], {
                links: linksFor(both), picked: CHATHAM,
            });
            await screen.findByText(/^Last sent: Boston/);
            fireEvent.click(sendButton());

            update({ links: linksFor(both, OFFICE), picked: null });
            // The other gauge does not wait.
            expect(await screen.findByText('Nothing sent yet')).toBeInTheDocument();
            update({ links: linksFor(both, KITCHEN) });
            await settle(20);
            expect(query).toHaveBeenCalledTimes(1);
            expect(screen.getByRole('progressbar')).toBeInTheDocument();

            expect(await screen.findByText(/^Last sent: Chatham/)).toBeInTheDocument();
            expect(screen.getByText('Station to send: Chatham, MA')).toBeInTheDocument();
        });

        it('stops waiting for a save after 30 seconds', async () => {
            const query = jest.fn(() => ({ data: { deviceSettings: typed(boston) } }));
            const { update } = setup([
                { ...stored(null), result: query, maxUsageCount: 5 },
                saving(jest.fn(), chatham, 10 * 60_000),
                stored(null, await keyOf(OFFICE.secret)),
            ], { links: linksFor(both), picked: CHATHAM });
            await screen.findByText(/^Last sent/);
            const realTimeout = setTimeout;
            jest.useFakeTimers();
            try {
                // Hashing in deviceKey takes real time.
                const pass = (ms: number) => act(async () => {
                    await jest.advanceTimersByTimeAsync(ms);
                    await new Promise((resolve) => realTimeout(resolve, 30));
                    await jest.advanceTimersByTimeAsync(5);
                });
                fireEvent.click(sendButton());
                update({ links: linksFor(both, OFFICE), picked: null });
                update({ links: linksFor(both, KITCHEN) });
                await pass(29_000);
                expect(query).toHaveBeenCalledTimes(1);
                await pass(1_100);
                expect(query).toHaveBeenCalledTimes(2);
                expect(screen.getByText(/^Last sent: Boston/)).toBeInTheDocument();
            } finally {
                jest.useRealTimers();
            }
        });

        it('waits for a newer save even after an older one has ended late', async () => {
            const query = jest.fn(() => ({ data: { deviceSettings: typed(boston) } }));
            const sent = jest.fn();
            const { update } = setup([
                { ...stored(null), result: query, maxUsageCount: 5 },
                saving(sent, chatham, 60_000),
                saving(sent, boston, 10 * 60_000),
                { ...stored(null, await keyOf(OFFICE.secret)), maxUsageCount: 5 },
            ], { links: linksFor(both), picked: CHATHAM });
            await screen.findByText(/^Last sent/);
            const realTimeout = setTimeout;
            jest.useFakeTimers();
            try {
                // Hashing in deviceKey takes real time.
                const pass = (ms: number) => act(async () => {
                    await jest.advanceTimersByTimeAsync(ms);
                    await new Promise((resolve) => realTimeout(resolve, 30));
                    await jest.advanceTimersByTimeAsync(5);
                });
                const leaveAndReturn = () => {
                    update({ links: linksFor(both, OFFICE), picked: null });
                    update({ links: linksFor(both, KITCHEN) });
                };
                fireEvent.click(sendButton());
                leaveAndReturn();
                await pass(31_000); // the load gives up waiting for the first save
                expect(query).toHaveBeenCalledTimes(2);
                fireEvent.click(sendButton());
                await pass(35_000); // the first save has ended, the second has not
                expect(sent).toHaveBeenCalledTimes(2);

                leaveAndReturn();
                await pass(1_000);
                expect(query).toHaveBeenCalledTimes(2);
                expect(screen.getByRole('progressbar')).toBeInTheDocument();
            } finally {
                jest.useRealTimers();
            }
        });

        it('leaves no timer behind once the save it waited for has ended', async () => {
            const { update } = setup([
                { ...stored(boston), maxUsageCount: 5 },
                saving(jest.fn(), chatham, 60),
                stored(null, await keyOf(OFFICE.secret)),
            ], { links: linksFor(both), picked: CHATHAM });
            await screen.findByText(/^Last sent/);
            const started = jest.spyOn(globalThis, 'setTimeout');
            const cleared = jest.spyOn(globalThis, 'clearTimeout');
            fireEvent.click(sendButton());
            update({ links: linksFor(both, OFFICE), picked: null });
            update({ links: linksFor(both, KITCHEN) });

            const waits = started.mock.calls.flatMap(([, ms], call) => (ms === 30_000 ? [call] : []));
            expect(waits).toHaveLength(1);
            const timer = started.mock.results[waits[0]].value;
            expect(cleared).not.toHaveBeenCalledWith(timer);
            await screen.findByText(/^Last sent/);
            expect(cleared).toHaveBeenCalledWith(timer);
        });

        it('loads what is stored if the save failed', async () => {
            const { update } = setup([
                { ...stored(boston), maxUsageCount: 5 },
                {
                    request: { query: SET_DEVICE_SETTINGS_MUTATION },
                    variableMatcher: () => true,
                    error: new Error('down'),
                    delay: 40,
                },
                stored(null, await keyOf(OFFICE.secret)),
            ], { links: linksFor(both), picked: CHATHAM });
            await screen.findByText(/^Last sent/);
            fireEvent.click(sendButton());
            update({ links: linksFor(both, OFFICE), picked: null });
            update({ links: linksFor(both, KITCHEN) });
            expect(await screen.findByText(/^Last sent: Boston/)).toBeInTheDocument();
        });
    });

    describe('with more than one gauge', () => {
        const both = [KITCHEN, OFFICE];

        it('lists them and selects the chosen one', async () => {
            const links = linksFor(both);
            setup([stored(boston)], { links });
            const choice = screen.getByLabelText('Tide gauge');
            expect(choice).toHaveDisplayValue('Kitchen');
            fireEvent.change(choice, { target: { value: '1' } });
            expect(links.select).toHaveBeenCalledWith(OFFICE.secret);
            await screen.findByText(/^Last sent/);
        });

        it('never shows a late answer for the gauge that was left', async () => {
            const { update, props } = setup([
                { ...stored(boston), delay: 30 },
                stored(null, await keyOf(OFFICE.secret)),
            ], { links: linksFor(both), picked: CHATHAM });
            await settle(10); // the first query is on its way

            update({ links: linksFor(both, OFFICE) });
            expect(props().onClearPick).toHaveBeenCalledTimes(1);
            update({ picked: null });
            await screen.findByText('Nothing sent yet');
            await settle(60);
            expect(screen.queryByText(/Boston/)).not.toBeInTheDocument();
            expect(screen.getByText('Pick a station on the map')).toBeInTheDocument();
        });

        it('ignores a late save for the gauge that was left', async () => {
            const { update, props } = setup([
                stored(boston),
                saving(jest.fn(), chatham, 30),
                stored(null, await keyOf(OFFICE.secret)),
            ], { links: linksFor(both), picked: CHATHAM });
            await screen.findByText(/^Last sent/);
            fireEvent.click(sendButton());

            update({ links: linksFor(both, OFFICE) });
            update({ picked: { id: '9447130', name: 'Seattle', state: 'WA' } });
            await settle(60);
            // Once for the switch, and not again for the save.
            expect(props().onClearPick).toHaveBeenCalledTimes(1);
            expect(screen.getByText('Nothing sent yet')).toBeInTheDocument();
            expect(screen.queryByText(SENT)).not.toBeInTheDocument();
            expect(screen.getByText('Station to send: Seattle, WA')).toBeInTheDocument();
        });

        it('keeps a pick made before the first gauge was linked, but not after the last was removed', async () => {
            const { update, props } = setup([stored(boston)], { links: linksFor([]), picked: CHATHAM });
            update({ links: linksFor() });
            await screen.findByText(/^Last sent/);
            expect(props().onClearPick).not.toHaveBeenCalled();
            update({ links: linksFor([]) });
            expect(props().onClearPick).toHaveBeenCalledTimes(1);
        });
    });

    describe('managing the gauge', () => {
        const link = `https://app.flowebb.com/#d=${KITCHEN.secret}`;
        const allowCopy = (writeText: jest.Mock) =>
            Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
        const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

        it('copies the private link, with a warning beside it', async () => {
            const writeText = jest.fn().mockResolvedValue(undefined);
            allowCopy(writeText);
            setup([stored(boston)]);
            await screen.findByText(/^Last sent/);
            expect(screen.getByText('Anyone with this link can change this gauge.')).toBeInTheDocument();
            press('Copy private link');
            expect(await screen.findByText('Link copied')).toBeInTheDocument();
            expect(writeText).toHaveBeenCalledWith(link);
            expect(screen.queryByLabelText('Private link')).not.toBeInTheDocument();
        });

        it.each([
            ['is refused', () => allowCopy(jest.fn().mockRejectedValue(new Error('denied')))],
            ['is not supported', () => {}],
        ])('shows the link to copy by hand when copying %s', async (_name, prepare) => {
            prepare();
            setup([stored(boston)]);
            press('Copy private link');
            const field = await screen.findByLabelText('Private link');
            expect(field).toHaveValue(link);
            expect(field).toHaveAttribute('readonly');
        });

        it('renames', async () => {
            const { props } = setup([stored(boston)]);
            press('Rename');
            const field = screen.getByLabelText('Gauge name');
            expect(field).toHaveValue('Kitchen');
            fireEvent.change(field, { target: { value: 'Galley' } });
            press('Save');
            expect(props().links.rename).toHaveBeenCalledWith(KITCHEN.secret, 'Galley');
            expect(screen.queryByLabelText('Gauge name')).not.toBeInTheDocument();
            await screen.findByText(/^Last sent/);
        });

        it('cancels a rename', async () => {
            const { props } = setup([stored(boston)]);
            press('Rename');
            press('Cancel');
            expect(props().links.rename).not.toHaveBeenCalled();
            expect(screen.queryByLabelText('Gauge name')).not.toBeInTheDocument();
            await screen.findByText(/^Last sent/);
        });

        it('removes, even when loading failed', async () => {
            const { props } = setup([{ ...stored(null), result: undefined, error: new Error('down') }]);
            await screen.findByText("Couldn't load what was last sent.");
            press('Remove from this browser');
            await waitFor(() => expect(props().links.remove).toHaveBeenCalledWith(KITCHEN.secret));
        });
    });
});
