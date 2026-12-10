import { Select, Text } from '@mantine/core';
import { CommandSection } from './CommandSection';
import type { SkyboxMenu } from '../teleop/useSkyboxes';

export function SkyboxSection({ skybox }: { skybox: SkyboxMenu }) {
  return (
    <CommandSection label="Skybox" expandByDefault={false}>
      <Select
        label="Background" size="xs" value={skybox.value}
        data={skybox.options.map(({ id, label }) => ({ value: id, label }))}
        onChange={(id) => { if (id) skybox.select(id); }}
      />
      <Text size="xs" role="status">{skybox.status}</Text>
      <Text size="xs" c="dimmed">
        Field: <a href="https://www.humus.name/">Emil Persson / Humus</a>, CC BY 3.0.
        Miramar: <a href="https://www.zfight.com/">Jockum Skoglund / hipshot</a>.
      </Text>
    </CommandSection>
  );
}
