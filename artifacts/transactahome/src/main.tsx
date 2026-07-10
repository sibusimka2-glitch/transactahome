import { createRoot } from 'react-dom/client';
import { setAuthTokenGetter, setBaseUrl } from '@workspace/api-client-react';
import App from './App';
import './index.css';

// Wire up auth token getter — reads JWT from localStorage before every API call
setAuthTokenGetter(() => localStorage.getItem('transactahome_token'));

// The Replit proxy mounts the API server at /api (see artifact.toml paths = ["/api"]).
// The generated hooks already prefix paths with /api from the OpenAPI spec, so no
// additional base URL is needed — leave it as '' which means same-origin relative.
const apiBase = import.meta.env.VITE_API_BASE_URL ?? '';
setBaseUrl(apiBase);

createRoot(document.getElementById('root')!).render(<App />);
