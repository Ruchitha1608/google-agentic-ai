// Network configuration and debugging utilities for React Native
import AsyncStorage from '@react-native-async-storage/async-storage';

export const NetworkConfig = {
  // Primary API base URL (default)
  API_BASE: 'http://192.168.29.41:8000',
  // API_BASE: 'https://488c552c9d98.ngrok-free.app',
  MODE: 'online', // 'online' or 'offline'
  
  // Candidate base URLs to try (no trailing slashes)
  FALLBACK_URLS: [
    'http://192.168.29.41:8000',
    'http://10.123.4.245:8000',
    'http://10.215.221.37:8000',
    'http://192.168.0.111:8000',
    'http://10.0.2.2:8000',   // Android emulator
    'http://localhost:8000',  // for simulator / dev host (may not be reachable from a physical device)
    'http://127.0.0.1:8000',
    // 'https://488c552c9d98.ngrok-free.app',
  ],

  // Paths to probe on each base URL (prefer JSON endpoints)
  PROBE_PATHS: ['/', '/openapi.json', '/health', '/api/health', '/docs'],

  TIMEOUT: 30000, // 30s for normal requests
  PROBE_TIMEOUT: 5000, // 5s per probe

  // Helper to build full URL safely
  _buildUrl: (base, endpoint = '/') => {
    if (endpoint.startsWith('http')) return endpoint;
    // strip trailing slashes
    const b = base.replace(/\/+$/, '');
    const e = endpoint.startsWith('/') ? endpoint : '/' + endpoint;
    return b + e;
  },

  // Test network connectivity across fallback URLs
  testConnection: async () => {
    const results = [];

    for (const base of NetworkConfig.FALLBACK_URLS) {
      let success = false;
      const tried = [];
      for (const path of NetworkConfig.PROBE_PATHS) {
        const url = NetworkConfig._buildUrl(base, path);
        tried.push(url);

        try {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), NetworkConfig.PROBE_TIMEOUT);

          // HEAD is lighter but not all servers respond to HEAD; use GET and avoid parsing JSON blindly.
          const resp = await fetch(url, { method: 'GET', signal: controller.signal, headers: { 'Accept': '*/*' } });
          clearTimeout(timeoutId);

          if (resp.ok) {
            // detect content type
            const ct = resp.headers.get('content-type') || '';
            let data = null;
            if (ct.includes('application/json')) {
              try { data = await resp.json(); } catch (e) { /* ignore json parse errors */ }
            }
            results.push({ base, path, url, status: 'success', statusCode: resp.status, contentType: ct, data });
            success = true;
            console.log(`✅ ${url} OK (${resp.status})`);
            break; // stop probing this base, we found a working endpoint
          } else {
            results.push({ base, path, url, status: 'error', statusCode: resp.status });
            console.log(`❌ ${url} HTTP ${resp.status}`);
          }
        } catch (err) {
          const msg = (err && err.name === 'AbortError') ? 'timeout' : (err && err.message) || String(err);
          results.push({ base, path, url, status: 'error', error: msg });
          console.log(`❌ ${url} failed: ${msg}`);
        }
      } // end probe paths

      if (success) {
        // prefer the first base that had a successful probe
        return { results, workingBase: base };
      }
    } // end bases

    // no working base
    return { results, workingBase: null };
  },

  // Finds best working URL, caches it in AsyncStorage
  getBestUrl: async () => {
    // prefer cached value
    const cached = await AsyncStorage.getItem('api_base');
    if (cached) {
      console.log(`Using cached API_BASE: ${cached}`);
      NetworkConfig.API_BASE = cached;
      return cached;
    }

    const { results, workingBase } = await NetworkConfig.testConnection();
    if (workingBase) {
      NetworkConfig.API_BASE = workingBase;
      await AsyncStorage.setItem('api_base', workingBase);
      console.log(`Using discovered API_BASE: ${workingBase}`);
      return workingBase;
    }

    console.error('No working API_BASE found via probes', results);
    throw new Error('Cannot find reachable backend');
  },

  // Enhanced fetch with timeout, FormData handling, and robust URL building
  safeFetch: async (endpoint, options = {}) => {
    // compute final url
    const url = endpoint.startsWith('http') ? endpoint : NetworkConfig._buildUrl(NetworkConfig.API_BASE, endpoint);

    // detect FormData
    const isFormData = options.body instanceof FormData;

    const timeout = options.timeout ?? NetworkConfig.TIMEOUT;
    const defaultHeaders = isFormData ? {} : {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
    };

    const mergedOptions = {
      method: 'GET',
      ...options,
      headers: {
        ...defaultHeaders,
        ...(options.headers || {}),
      },
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    try {
      console.log(`➡️ safeFetch ${mergedOptions.method} ${url}`);
      const resp = await fetch(url, { ...mergedOptions, signal: controller.signal });
      clearTimeout(timeoutId);

      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        const err = new Error(`HTTP ${resp.status} ${resp.statusText}: ${text}`);
        err.status = resp.status;
        throw err;
      }

      // try to parse JSON, but fallback to text
      const ct = resp.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        return await resp.json();
      }
      return await resp.text();
    } catch (err) {
      clearTimeout(timeoutId);
      if (err && err.name === 'AbortError') throw new Error('Request timed out');
      console.error(`Network request failed for ${url}:`, err);
      throw err;
    }
  },

  // toggle offline/online modes (example)
  setMode: async (mode) => {
    if (mode === 'offline') {
      NetworkConfig.API_BASE = 'http://10.123.4.245:8000/hybrid';
      NetworkConfig.MODE = 'offline';
      await AsyncStorage.setItem('api_mode', 'offline');
      await AsyncStorage.setItem('api_base', NetworkConfig.API_BASE);
    } else {
      NetworkConfig.API_BASE = 'http://192.168.29.41:8000';
      NetworkConfig.MODE = 'online';
      await AsyncStorage.setItem('api_mode', 'online');
      await AsyncStorage.setItem('api_base', NetworkConfig.API_BASE);
    }
  },

  getMode: async () => {
    return (await AsyncStorage.getItem('api_mode')) || 'online';
  }
};

export default NetworkConfig;
