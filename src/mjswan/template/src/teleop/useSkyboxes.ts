import { useCallback, useEffect, useRef, useState } from 'react';
import type { MjswanEngine } from '../engine';
import type { SkyboxOption } from './xrPages';

export interface SkyboxMenu {
  options: readonly SkyboxOption[];
  value: string;
  status: string;
  select(id: string): void;
}

/** The host fetches its sky library; the engine receives only decoded asset bytes. */
export function useSkyboxes(engine: MjswanEngine | null, enabled: boolean, base: string): SkyboxMenu {
  const [options, setOptions] = useState<SkyboxOption[]>([]);
  const [value, setValue] = useState('black');
  const [status, setStatus] = useState('Black');
  const current = useRef('black');
  const request = useRef(0);
  useEffect(() => {
    if (!enabled || !engine) return;
    let active = true;
    void fetch(new URL('skybox/index.json', new URL(base, location.href)))
      .then(async (response) => {
        if (!response.ok) throw new Error(`Skybox catalog: HTTP ${response.status}`);
        const entries = await response.json() as SkyboxOption[];
        if (active) setOptions(entries);
      }).catch((error: unknown) => { if (active) setStatus(String(error)); });
    return () => { active = false; request.current++; };
  }, [engine, enabled, base]);

  const select = useCallback((id: string) => {
    const choice = options.find((entry) => entry.id === id);
    if (!engine || !choice) return;
    const version = ++request.current;
    current.current = id;
    setValue(id);
    setStatus(choice.path ? `Loading ${choice.label}…` : 'Black');
    void engine.graphics.setBackground(choice.path ? async () => {
      const response = await fetch(new URL(`skybox/${choice.path}`, new URL(base, location.href)));
      if (!response.ok) throw new Error(`Skybox image: HTTP ${response.status}`);
      return response.arrayBuffer();
    } : null).then(() => {
      if (version === request.current) setStatus(choice.label);
    }).catch((error: unknown) => {
      if (version === request.current) setStatus(`Skybox failed: ${String(error)}`);
    });
  }, [engine, options, base]);

  useEffect(() => { select(current.current); }, [select]);
  return { options, value, status, select };
}
