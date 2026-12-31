import { gql } from '@apollo/client';

/** What FlowEbb last stored for a tide gauge. */
export interface DeviceSettings {
    version: string;
    /** UTC, RFC 3339. */
    updatedAt: string;
    screens: string[];
    intervalSeconds: number;
    station: { id: string; name: string; state: string };
}

// The key and the secret are private, so pass them only as variables. The
// server keeps the text of recent queries in memory.

export const DEVICE_SETTINGS_QUERY = gql`
    query GetDeviceSettings($key: String!) {
        deviceSettings(key: $key) {
            version
            updatedAt
            screens
            intervalSeconds
            station {
                id
                name
                state
            }
        }
    }
`;

export const SET_DEVICE_SETTINGS_MUTATION = gql`
    mutation SetDeviceSettings($secret: String!, $settings: DeviceSettingsInput!) {
        setDeviceSettings(secret: $secret, settings: $settings) {
            version
            updatedAt
            screens
            intervalSeconds
            station {
                id
                name
                state
            }
        }
    }
`;
