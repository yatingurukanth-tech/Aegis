import { APP_NAME, APP_VERSION, DEFAULT_MODES } from '@aegis/core';

export function App() {
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem', lineHeight: 1.5 }}>
      <h1>AEGIS SWARM</h1>
      <p>
        Autonomous Emergency Response &amp; Supply Chain Logistics Swarm ({APP_NAME} v{APP_VERSION})
      </p>
      <p>Supported modes: {DEFAULT_MODES.join(', ')}</p>
    </main>
  );
}
