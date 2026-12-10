import type { ReactNode } from 'react';
import { ActionIcon, Badge, Box, Checkbox, Group, Paper, Stack, Text } from '@mantine/core';
import { IconX } from '@tabler/icons-react';
import { CommandSection } from './CommandSection';
import type { FsmSnapshot, FsmStateId } from '../teleop/v038Orchestrator';
import type { SafetySnapshot } from '../teleop/v038Safety';

interface NodeDef {
  id: FsmStateId;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  sub: string;
  isProcess: boolean;
}

const NODES: readonly NodeDef[] = [
  { id: 'BIPED', x: 10, y: 30, w: 92, h: 38, title: 'BIPED', sub: '双足步态', isProcess: false },
  { id: 'TRANSITION_DOWN', x: 126, y: 24, w: 94, h: 23, title: 'DOWN', sub: '直立→四足', isProcess: true },
  { id: 'TRANSITION_UP', x: 126, y: 51, w: 94, h: 23, title: 'UP', sub: '四足→直立', isProcess: true },
  { id: 'CRAWL', x: 244, y: 30, w: 92, h: 38, title: 'CRAWL', sub: '四足步态', isProcess: false },
  { id: 'BIPED_IDLE', x: 10, y: 94, w: 92, h: 38, title: 'IDLE', sub: '双足待机', isProcess: false },
  { id: 'CRAWL_IDLE', x: 244, y: 94, w: 92, h: 38, title: 'C-IDLE', sub: '四足待机', isProcess: false },
  { id: 'BIPED_MOTION', x: 10, y: 156, w: 92, h: 30, title: 'B-MOTION', sub: '双足表演', isProcess: true },
  { id: 'CRAWL_MOTION', x: 244, y: 156, w: 92, h: 30, title: 'C-MOTION', sub: '四足表演', isProcess: true },
  { id: 'SAFETY_DAMPED', x: 10, y: 212, w: 92, h: 38, title: 'E-STOP', sub: '急停阻尼', isProcess: false },
  { id: 'RECOVERY', x: 126, y: 216, w: 94, h: 30, title: 'RECOVERY', sub: '倒地恢复', isProcess: true },
  { id: 'GETUP', x: 244, y: 216, w: 92, h: 30, title: 'GETUP', sub: '趴卧起身', isProcess: true },
  { id: 'PRONE', x: 126, y: 276, w: 94, h: 38, title: 'PRONE', sub: '趴卧稳态', isProcess: false },
  { id: 'SHUTDOWN', x: 244, y: 276, w: 92, h: 38, title: 'SHUTDOWN', sub: '关机无力', isProcess: false },
  { id: 'GETDOWN', x: 244, y: 338, w: 92, h: 30, title: 'GETDOWN', sub: '关机趴下', isProcess: true },
];

const EDGES: ReadonlyArray<readonly [string, string]> = [
  ['BIPED->TRANSITION_DOWN', 'M 102 40 L 126 35'],
  ['TRANSITION_DOWN->CRAWL', 'M 220 35 L 244 40'],
  ['CRAWL->TRANSITION_UP', 'M 244 58 L 220 63'],
  ['TRANSITION_UP->BIPED', 'M 126 63 L 102 58'],
  ['BIPED->BIPED_IDLE', 'M 40 68 L 40 94'],
  ['BIPED_IDLE->BIPED', 'M 72 94 L 72 68'],
  ['BIPED_IDLE->BIPED_MOTION', 'M 40 132 L 40 156'],
  ['BIPED_MOTION->BIPED_IDLE', 'M 72 156 L 72 132'],
  ['CRAWL->CRAWL_IDLE', 'M 274 68 L 274 94'],
  ['CRAWL_IDLE->CRAWL', 'M 306 94 L 306 68'],
  ['CRAWL_IDLE->CRAWL_MOTION', 'M 274 132 L 274 156'],
  ['CRAWL_MOTION->CRAWL_IDLE', 'M 306 156 L 306 132'],
  ['SAFETY_DAMPED->RECOVERY', 'M 102 231 L 126 231'],
  ['RECOVERY->PRONE', 'M 173 246 L 173 276'],
  ['PRONE->GETUP', 'M 220 282 L 254 246'],
  ['GETUP->CRAWL', 'M 336 231 L 354 231 L 354 56 L 336 56'],
  ['PRONE->SHUTDOWN', 'M 220 295 L 244 295'],
  ['SHUTDOWN->GETUP', 'M 290 276 L 290 246'],
  ['CRAWL->GETDOWN', 'M 336 42 L 372 42 L 372 353 L 336 353'],
  ['GETDOWN->SHUTDOWN', 'M 290 338 L 290 314'],
];

function nodeStyle(id: FsmStateId, active: boolean): { stroke: string; fill: string; text: string; sub: string } {
  if (!active) {
    return {
      stroke: 'rgba(120, 140, 165, 0.48)',
      fill: 'rgba(130, 151, 180, 0.08)',
      text: 'currentColor',
      sub: 'var(--mantine-color-dimmed)',
    };
  }
  let accent = '#1971c2';
  if (id === 'SAFETY_DAMPED') accent = '#e03131';
  else if (id === 'RECOVERY' || id === 'GETUP') accent = '#e8590c';
  else if (id === 'GETDOWN' || id === 'SHUTDOWN') accent = '#5f3dc4';
  else if (id === 'PRONE' || id === 'BIPED_IDLE' || id === 'CRAWL_IDLE') accent = '#0c8599';
  else if (id === 'BIPED_MOTION' || id === 'CRAWL_MOTION') accent = '#2f9e44';
  return {
    stroke: accent,
    fill: accent,
    text: '#ffffff',
    sub: 'rgba(255, 255, 255, 0.90)',
  };
}

function FsmDiagramSvg({ fsm, idPrefix }: { fsm: FsmSnapshot; idPrefix: string }) {
  const arrowId = `${idPrefix}-arrow`;
  const arrowActiveId = `${idPrefix}-arrow-active`;
  return (
    <svg viewBox="0 0 384 378" width="100%" style={{ display: 'block', width: '100%', height: 'auto' }}>
      <defs>
        <marker id={arrowId} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.2" markerHeight="5.2" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="rgba(120,140,165,0.62)" />
        </marker>
        <marker id={arrowActiveId} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.2" markerHeight="6.2" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#228be6" />
        </marker>
      </defs>

      <rect x="10" y="5" width="14" height="9" rx="2.5" fill="rgba(130,151,180,0.12)" stroke="rgba(120,140,165,0.72)" strokeWidth="1.5" />
      <text x="29" y="13" fontSize="8.8" fill="var(--mantine-color-dimmed)">稳态 (State)</text>
      <rect x="110" y="5" width="16" height="9" rx="4.5" fill="rgba(130,151,180,0.12)" stroke="rgba(120,140,165,0.72)" strokeWidth="1.2" strokeDasharray="3.5 2" />
      <text x="131" y="13" fontSize="8.8" fill="var(--mantine-color-dimmed)">过程/过渡 (Process)</text>

      {EDGES.map(([key, d]) => {
        const active = key === fsm.lastTransition;
        return (
          <path
            key={key}
            d={d}
            fill="none"
            stroke={active ? '#228be6' : 'rgba(120,140,165,0.46)'}
            strokeWidth={active ? 2.2 : 1.2}
            strokeLinejoin="round"
            markerEnd={`url(#${active ? arrowActiveId : arrowId})`}
          />
        );
      })}

      {NODES.map((n) => {
        const active = n.id === fsm.state;
        const st = nodeStyle(n.id, active);
        const rx = n.isProcess ? n.h / 2 : 7;
        const cx = n.x + n.w / 2;
        const yTitle = n.y + (n.h <= 24 ? 11 : 15);
        const ySub = n.y + n.h - (n.h <= 24 ? 3 : 6);
        return (
          <g key={n.id}>
            <rect
              x={n.x}
              y={n.y}
              width={n.w}
              height={n.h}
              rx={rx}
              fill={st.fill}
              stroke={st.stroke}
              strokeWidth={active ? 2.1 : n.isProcess ? 1.2 : 1.6}
              strokeDasharray={n.isProcess && !active ? '4 2.2' : undefined}
            />
            <text x={cx} y={yTitle} textAnchor="middle" fontSize="9.5" fontWeight="700" fill={st.text}>
              {n.title}
            </text>
            <text x={cx} y={ySub} textAnchor="middle" fontSize="8.5" fill={st.sub}>
              {n.sub}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function FsmFooter({ fsm }: { fsm: FsmSnapshot }) {
  const extras: string[] = [];
  if (fsm.activeSkillLabel) {
    const pct = fsm.progress !== null ? ` (${Math.round(fsm.progress * 100)}%)` : '';
    extras.push(`${fsm.activeSkillLabel}${pct}`);
  } else if (fsm.idleRemaining !== null) {
    extras.push(`${fsm.inCooldown ? '冷却' : '闲置'} ${fsm.idleRemaining.toFixed(1)}s`);
  } else if (fsm.state === 'SAFETY_DAMPED' && fsm.autoRecovery) {
    extras.push(`停稳自救 ${fsm.settleElapsed.toFixed(1)}/${fsm.settleTarget.toFixed(1)}s`);
  }
  if (fsm.blending) extras.push('平滑交接中');

  return (
    <Stack gap={3}>
      <Group justify="space-between" wrap="nowrap" gap={6}>
        <Text size="xs" fw={600} style={{ whiteSpace: 'nowrap' }}>
          当前: {fsm.stateLabel}
        </Text>
        <Text size="xs" c="dimmed" truncate style={{ textAlign: 'right' }}>
          {extras.join(' · ')}
        </Text>
      </Group>
      <Text size="xs" c="dimmed" truncate title={fsm.note} style={{ fontSize: '0.7rem' }}>
        {fsm.note || '\u00a0'}
      </Text>
    </Stack>
  );
}

export function FsmSection({
  fsm,
  showFloatingFsm,
  onShowFloatingFsmChange,
}: {
  fsm: FsmSnapshot;
  showFloatingFsm: boolean;
  onShowFloatingFsmChange: (show: boolean) => void;
}) {
  return (
    <CommandSection label="状态机 · FSM 可视化" expandByDefault>
      <Stack gap={6} px={10} py={4}>
        <Checkbox
          size="xs"
          label="左上角悬浮窗显示状态机"
          checked={showFloatingFsm}
          onChange={(e) => onShowFloatingFsmChange(e.currentTarget.checked)}
        />
        <FsmDiagramSvg fsm={fsm} idPrefix="sidebar-fsm" />
        <FsmFooter fsm={fsm} />
      </Stack>
    </CommandSection>
  );
}

/** Floating top-left frosted-glass HUD stack matching mjswan's glass-panel style. */
export function V038FloatingHud({
  visible,
  teleopCard,
  fsm,
  safety,
  showFsm,
  showSafety,
  onCloseFsm,
  onCloseSafety,
}: {
  visible: boolean;
  teleopCard?: ReactNode;
  fsm: FsmSnapshot;
  safety: SafetySnapshot;
  showFsm: boolean;
  showSafety: boolean;
  onCloseFsm: () => void;
  onCloseSafety: () => void;
}) {
  if (!visible || (!teleopCard && !showFsm && !showSafety)) return null;

  return (
    <Box
      style={{
        position: 'fixed',
        top: 14,
        left: 14,
        zIndex: 40,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        maxWidth: 'min(336px, calc(100vw - 28px))',
        maxHeight: 'calc(100vh - 28px)',
        overflowY: 'auto',
        pointerEvents: 'none',
      }}
    >
      {teleopCard}
      {showFsm && (
        <Paper
          className="glass-panel"
          p={10}
          style={{ width: 320, maxWidth: '100%', pointerEvents: 'auto' }}
        >
          <Group justify="space-between" mb={4} wrap="nowrap">
            <Text size="xs" fw={650} style={{ letterSpacing: '0.01em' }}>
              状态机 · FSM 实时流向
            </Text>
            <ActionIcon size="xs" variant="subtle" color="gray" aria-label="关闭状态机悬浮窗" onClick={onCloseFsm}>
              <IconX size={13} />
            </ActionIcon>
          </Group>
          <FsmDiagramSvg fsm={fsm} idPrefix="hud-fsm" />
          <Box mt={4}>
            <FsmFooter fsm={fsm} />
          </Box>
        </Paper>
      )}

      {showSafety && (
        <Paper
          className="glass-panel"
          p={10}
          style={{ width: 320, maxWidth: '100%', pointerEvents: 'auto' }}
        >
          <Group justify="space-between" mb={6} wrap="nowrap">
            <Group gap={6}>
              <Text size="xs" fw={650}>安全围栏 · 实时监看</Text>
              <Badge
                size="xs"
                variant="light"
                color={safety.latched ? 'red' : safety.enabled ? 'teal' : 'orange'}
              >
                {safety.latched ? '阻尼锁存' : safety.enabled ? '监测中' : '仅监看'}
              </Badge>
            </Group>
            <ActionIcon size="xs" variant="subtle" color="gray" aria-label="关闭安全监看悬浮窗" onClick={onCloseSafety}>
              <IconX size={13} />
            </ActionIcon>
          </Group>
          <Stack gap={3}>
            {safety.rules.map((r) => {
              const val = safety.values[r.key] ?? 0;
              const isTrip = !Number.isFinite(val) || val >= r.trip;
              const isWarn = !isTrip && val >= r.warning;
              return (
                <Group key={r.key} justify="space-between" gap={6} wrap="nowrap">
                  <Text size="xs" style={{ fontSize: '0.72rem', opacity: r.enabled ? 1 : 0.65 }}>
                    {r.label}
                  </Text>
                  <Text
                    size="xs"
                    fw={isTrip || isWarn ? 600 : 500}
                    c={isTrip ? 'red' : isWarn ? 'orange' : undefined}
                    style={{ fontSize: '0.72rem', fontVariantNumeric: 'tabular-nums' }}
                  >
                    {Number.isFinite(val) ? val.toFixed(2) : 'NaN'} {r.unit} / {r.trip}
                  </Text>
                </Group>
              );
            })}
          </Stack>
        </Paper>
      )}
    </Box>
  );
}
