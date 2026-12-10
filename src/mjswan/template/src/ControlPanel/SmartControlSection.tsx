import { Button, Checkbox, Divider, Group, SimpleGrid, Stack, Text } from '@mantine/core';
import { CommandSection } from './CommandSection';
import {
  BIPED_SKILLS,
  CRAWL_SKILLS,
  type FsmSnapshot,
} from '../teleop/v038Orchestrator';

export interface SmartControlPanelProps {
  fsm: FsmSnapshot;
  latched: boolean;
  onAutoIdleChange: (enabled: boolean) => void;
  onAutoRecoveryChange: (enabled: boolean) => void;
  onStartupBiped: () => void;
  onStartupCrawl: () => void;
  onShutdown: () => void;
  onRecovery: () => void;
  onGetup: () => void;
  onRequestMotion: (group: 'biped' | 'crawl', skillIdx: number) => void;
}

export function SmartControlSection({
  fsm,
  latched,
  onAutoIdleChange,
  onAutoRecoveryChange,
  onStartupBiped,
  onStartupCrawl,
  onShutdown,
  onRecovery,
  onGetup,
  onRequestMotion,
}: SmartControlPanelProps) {
  const inBiped = fsm.state === 'BIPED' || fsm.state === 'BIPED_IDLE' || fsm.state === 'BIPED_MOTION';
  const inCrawl = fsm.state === 'CRAWL' || fsm.state === 'CRAWL_IDLE' || fsm.state === 'CRAWL_MOTION';
  const busyPower = fsm.state === 'RECOVERY' || fsm.state === 'GETUP' || fsm.state === 'GETDOWN';

  return (
    <CommandSection label="智能控制 · 表演与自救" expandByDefault>
      <Stack gap={6} px={10} py={4}>
        {!fsm.ready && (
          <Text size="xs" c="dimmed">
            {fsm.loadError ? `模型加载失败: ${fsm.loadError}` : '正在加载 V038 扩展模型…'}
          </Text>
        )}

        <Checkbox
          size="xs"
          label="闲置自动表演 (3s→动作→冷却)"
          checked={fsm.autoIdle}
          onChange={(e) => onAutoIdleChange(e.currentTarget.checked)}
        />
        <Checkbox
          size="xs"
          label="急停后自动倒地自救 (Recovery→Getup)"
          checked={fsm.autoRecovery}
          onChange={(e) => onAutoRecoveryChange(e.currentTarget.checked)}
        />

        <Group gap={6} grow>
          <Button
            size="xs"
            radius="md"
            variant="light"
            color="teal"
            disabled={!fsm.ready || busyPower}
            onClick={onStartupBiped}
          >
            开机到双足
          </Button>
          <Button
            size="xs"
            radius="md"
            variant="light"
            color="blue"
            disabled={!fsm.ready || busyPower}
            onClick={onStartupCrawl}
          >
            开机到四足
          </Button>
        </Group>

        <Button
          size="xs"
          radius="md"
          variant="light"
          color="red"
          fullWidth
          disabled={!fsm.ready || latched || busyPower}
          onClick={onShutdown}
        >
          关机 (Getdown 缓慢趴下)
        </Button>

        <Divider my={2} opacity={0.35} />

        <Group gap={6} grow>
          <Button
            size="xs"
            radius="md"
            variant="light"
            color="orange"
            disabled={!fsm.ready}
            onClick={onRecovery}
          >
            手动 Recovery
          </Button>
          <Button
            size="xs"
            radius="md"
            variant="light"
            color="yellow"
            disabled={!fsm.ready || inBiped}
            onClick={onGetup}
          >
            手动 Getup
          </Button>
        </Group>
      </Stack>

      <CommandSection label="双足动作 (Biped)" expandByDefault={false}>
        <SimpleGrid cols={2} spacing={5} px={10} py={4}>
          {BIPED_SKILLS.map((sk) => {
            const active = fsm.activeSkillCode === sk.code;
            return (
              <Button
                key={sk.code}
                size="xs"
                radius="md"
                variant={active ? 'filled' : 'light'}
                color="blue"
                disabled={!fsm.ready || latched || !inBiped || sk.disabled}
                onClick={() => onRequestMotion('biped', sk.index)}
                styles={{ label: { fontSize: '0.72rem' } }}
              >
                {sk.labelZh}
              </Button>
            );
          })}
        </SimpleGrid>
      </CommandSection>

      <CommandSection label="四足动作 (Crawl)" expandByDefault={false}>
        <SimpleGrid cols={2} spacing={5} px={10} py={4}>
          {CRAWL_SKILLS.map((sk) => {
            const active = fsm.activeSkillCode === sk.code;
            return (
              <Button
                key={sk.code}
                size="xs"
                radius="md"
                variant={active ? 'filled' : 'light'}
                color="cyan"
                disabled={!fsm.ready || latched || !inCrawl || sk.disabled}
                onClick={() => onRequestMotion('crawl', sk.index)}
                styles={{ label: { fontSize: '0.72rem' } }}
              >
                {sk.labelZh}
              </Button>
            );
          })}
        </SimpleGrid>
      </CommandSection>
    </CommandSection>
  );
}
