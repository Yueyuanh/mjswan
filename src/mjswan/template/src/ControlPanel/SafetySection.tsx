import { Badge, Box, Button, Checkbox, Group, Stack, Text } from '@mantine/core';
import { CommandSection } from './CommandSection';
import type { SafetySnapshot, SafetyStageStatus } from '../teleop/v038Safety';

export interface SafetyPanelProps {
  safety: SafetySnapshot;
  showFloatingWatch: boolean;
  onShowFloatingWatchChange: (show: boolean) => void;
  onEnabledChange: (enabled: boolean) => void;
  onManualDamping: () => void;
  onRestart: () => void;
}

const STAGE_LABELS: Record<'health' | 'imu' | 'motor' | 'output', string> = {
  health: '健康',
  imu: 'IMU',
  motor: '电机',
  output: '输出',
};

function stageColor(status: SafetyStageStatus): string {
  if (status === 'trip') return 'red';
  if (status === 'warning') return 'orange';
  if (status === 'pass') return 'teal';
  return 'gray';
}

function ruleValueColor(val: number, warning: number, trip: number): string | undefined {
  if (!Number.isFinite(val) || val >= trip) return 'red';
  if (val >= warning) return 'orange';
  return undefined;
}

export function SafetySection({
  safety,
  showFloatingWatch,
  onShowFloatingWatchChange,
  onEnabledChange,
  onManualDamping,
  onRestart,
}: SafetyPanelProps) {
  const statusColor = safety.latched ? 'red' : safety.enabled ? 'teal' : 'orange';
  const statusText = safety.latched
    ? `阻尼锁存 · ${safety.reason || '已触发'}`
    : safety.enabled
      ? '安全监测中'
      : '已关闭自动拦截（仅监看）';

  return (
    <CommandSection label="安全检测 · RULES v1" expandByDefault>
      <Stack gap={6} px={10} py={4}>
        <Group justify="space-between" wrap="nowrap" gap={6}>
          <Checkbox
            size="xs"
            label="使能安全检测"
            checked={safety.enabled}
            onChange={(e) => onEnabledChange(e.currentTarget.checked)}
          />
          <Checkbox
            size="xs"
            label="悬浮监看"
            checked={showFloatingWatch}
            onChange={(e) => onShowFloatingWatchChange(e.currentTarget.checked)}
          />
        </Group>

        <Badge
          color={statusColor}
          variant="light"
          size="sm"
          radius="md"
          fullWidth
          styles={{ label: { textTransform: 'none', fontWeight: 600 } }}
        >
          {statusText}
        </Badge>

        <Group gap={4} grow>
          {(['health', 'imu', 'motor', 'output'] as const).map((k) => (
            <Badge
              key={k}
              size="xs"
              radius="sm"
              variant="light"
              color={stageColor(safety.stages[k])}
              styles={{ label: { textTransform: 'none' } }}
            >
              {STAGE_LABELS[k]}
            </Badge>
          ))}
        </Group>

        <Group gap={6} grow>
          <Button
            size="xs"
            radius="md"
            color="red"
            variant="light"
            onClick={onManualDamping}
            disabled={safety.latched}
          >
            立即阻尼
          </Button>
          <Button
            size="xs"
            radius="md"
            color="blue"
            variant="light"
            onClick={onRestart}
          >
            重置并解除锁存
          </Button>
        </Group>
      </Stack>

      <CommandSection label="安全读数与阈值" expandByDefault={false}>
        <Stack gap={4} px={10} py={4}>
          {safety.rules.map((rule) => {
            const val = safety.values[rule.key] ?? 0;
            const peak = safety.peaks[rule.key] ?? 0;
            const worst = safety.worstJoint[rule.key];
            const color = ruleValueColor(val, rule.warning, rule.trip);
            return (
              <Box
                key={rule.key}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'baseline',
                  gap: 6,
                  fontSize: '0.72rem',
                  opacity: rule.enabled ? 1 : 0.65,
                }}
              >
                <Text size="xs" style={{ fontSize: '0.72rem', flexShrink: 0 }}>
                  {rule.label}
                  {!rule.enabled ? ' (参考)' : ''}
                </Text>
                <Text
                  size="xs"
                  c={color}
                  fw={color ? 600 : 500}
                  style={{ fontSize: '0.72rem', fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}
                  title={`峰值 ${peak.toFixed(2)}${rule.unit} | 预警 ${rule.warning} / 触发 ${rule.trip} / 硬限 ${rule.hard}${worst ? ` | 最大关节: ${worst}` : ''}`}
                >
                  {Number.isFinite(val) ? val.toFixed(2) : 'NaN'} {rule.unit}
                  <span style={{ opacity: 0.55 }}> / {rule.trip}</span>
                </Text>
              </Box>
            );
          })}
          {safety.events.length > 0 && (
            <Text size="xs" c="dimmed" style={{ fontSize: '0.68rem', marginTop: 2 }}>
              最近触发: {safety.events[safety.events.length - 1].reason}
            </Text>
          )}
        </Stack>
      </CommandSection>
    </CommandSection>
  );
}
