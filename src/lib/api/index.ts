/**
 * Picks the backend: the Node.js + MySQL server when VITE_API_URL is set
 * (normally "/api", see .env.example), otherwise the offline demo.
 */
import { createDemoApi } from './demoApi';
import { createServerApi } from './serverApi';

const url = (import.meta.env.VITE_API_URL as string | undefined)?.trim();

export const api = url ? createServerApi(url) : createDemoApi();
export type { Api, BookInput, LiveTopic } from './api';
