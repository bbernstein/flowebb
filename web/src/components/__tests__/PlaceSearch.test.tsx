import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PlaceSearch from '../PlaceSearch';
import { Place, searchPlaces } from '@/utils/placeSearch';
import { Station } from '@/types';

jest.mock('@/utils/placeSearch', () => ({ searchPlaces: jest.fn() }));

const FAILED = "Place search isn't available right now. You can still use the map.";
const NEAREST = 'Nearest station: Chatham (1.2 mi away)';
const place = (label: string): Place => ({ label, lat: 41.68, lon: -69.96 });
const CHATHAM = place('Chatham, Massachusetts');
const LONDON = place('Chatham, Kent');
const station = { id: '8447435', name: 'Chatham', state: 'MA', distance: 1.93 } as Station;

const search = searchPlaces as jest.Mock;
const onChoose = jest.fn();

const box = () => screen.getByLabelText('Search a town or place');
const button = () => screen.getByRole('button', { name: 'Search' });
// user-event does not wrap its own updates in act here.
const type = (text: string) => act(() => userEvent.type(box(), text));
const click = (element: HTMLElement) => act(() => userEvent.click(element));
const result = (name: string) => screen.findByRole('button', { name });

/** A promise to settle later. */
function later<T>() {
    let resolve: (value: T) => void = () => {};
    let reject: (error: Error) => void = () => {};
    const promise = new Promise<T>((ok, fail) => {
        resolve = ok;
        reject = fail;
    });
    return { promise, resolve, reject };
}

beforeEach(() => {
    search.mockReset().mockResolvedValue([CHATHAM, LONDON]);
    onChoose.mockReset().mockResolvedValue(station);
    render(<PlaceSearch onChoose={onChoose}/>);
});

describe('PlaceSearch', () => {
    it('says where searches go, with a link to the credit', () => {
        expect(screen.getByText(/^Searches are sent to Photon/))
            .toHaveTextContent('Searches are sent to Photon, a map search service. © OpenStreetMap contributors');
        expect(screen.getByRole('link', { name: '© OpenStreetMap contributors' }))
            .toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');
    });

    it('suggests adding the state', () => {
        expect(box()).toHaveAttribute('placeholder', 'e.g. Chatham, MA');
    });

    it.each([
        [[CHATHAM, LONDON], '2 places found'],
        [[CHATHAM], '1 place found'],
    ])('tells screen readers how many places there are', async (places, count) => {
        search.mockResolvedValue(places);
        await type('Chatham{Enter}');
        await result('Chatham, Massachusetts');
        expect(screen.getByRole('status')).toHaveTextContent(count);
    });

    it('sends nothing while typing', async () => {
        await type('Chatham');
        expect(search).not.toHaveBeenCalled();
    });

    it.each([
        ['Enter', () => type('{Enter}')],
        ['the button', () => click(button())],
    ])('searches on %s, sending only the text', async (_name, submit) => {
        await type('Chatham');
        await submit();
        expect(await result('Chatham, Massachusetts')).toBeInTheDocument();
        expect(await result('Chatham, Kent')).toBeInTheDocument();
        expect(search).toHaveBeenCalledTimes(1);
        expect(search).toHaveBeenCalledWith('Chatham', expect.any(AbortSignal));
        expect(onChoose).not.toHaveBeenCalled();
    });

    it('sends nothing for blank text', async () => {
        await type('  {Enter}');
        expect(button()).toBeDisabled();
        expect(search).not.toHaveBeenCalled();
    });

    it('says when nothing is found', async () => {
        search.mockResolvedValue([]);
        await type('zzz{Enter}');
        expect(await screen.findByText('No places found.')).toBeInTheDocument();
    });

    it('says when it fails, and recovers', async () => {
        search.mockRejectedValueOnce(new Error('down'));
        await type('Chatham{Enter}');
        expect(await screen.findByText(FAILED)).toBeInTheDocument();
        await click(button());
        await result('Chatham, Kent');
        expect(screen.queryByText(FAILED)).not.toBeInTheDocument();
    });

    it.each(['answers', 'fails'])('ignores an older search that %s late', async (outcome) => {
        const older = later<Place[]>();
        search.mockReturnValueOnce(older.promise);
        await type('Bos{Enter}');
        await type('ton{Enter}');
        await result('Chatham, Kent');
        expect(search.mock.calls[0][1].aborted).toBe(true);
        await act(async () => (outcome === 'answers' ? older.resolve([place('Old')]) : older.reject(new Error('x'))));
        expect(screen.getByRole('button', { name: 'Chatham, Kent' })).toBeInTheDocument();
        expect(screen.queryByText('Old')).not.toBeInTheDocument();
        expect(screen.queryByText(FAILED)).not.toBeInTheDocument();
    });

    it('chooses once, clears the list, shows the distance and keeps focus nearby', async () => {
        await type('Chatham{Enter}');
        await click(await result('Chatham, Massachusetts'));
        expect(onChoose).toHaveBeenCalledTimes(1);
        expect(onChoose).toHaveBeenCalledWith(CHATHAM);
        expect(screen.queryByRole('list')).not.toBeInTheDocument();
        expect(await screen.findByText(NEAREST)).toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveFocus();
    });

    it('says nothing about a station when there is none to show', async () => {
        onChoose.mockResolvedValue(null);
        await type('Chatham{Enter}');
        await click(await result('Chatham, Massachusetts'));
        await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
        expect(screen.queryByText(/Nearest station/)).not.toBeInTheDocument();
    });

    it('does not show a late distance over a newer search', async () => {
        const chosen = later<Station | null>();
        onChoose.mockReturnValue(chosen.promise);
        await type('Chatham{Enter}');
        await click(await result('Chatham, Massachusetts'));
        await click(button());
        await result('Chatham, Kent');
        await act(async () => chosen.resolve(station));
        expect(screen.queryByText(NEAREST)).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Chatham, Kent' })).toBeInTheDocument();
    });

    it('shows labels as text', async () => {
        search.mockResolvedValue([place('<img src=x> Bay')]);
        await type('x{Enter}');
        expect(await result('<img src=x> Bay')).toBeInTheDocument();
        expect(document.querySelector('img')).toBeNull();
    });
});
