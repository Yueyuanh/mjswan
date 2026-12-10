import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActionIcon,
  Anchor,
  Box,
  Button,
  Checkbox,
  Divider,
  Image,
  Menu,
  Modal,
  Select,
  Stack,
  Tabs,
  Text,
  Tooltip,
  type ComboboxData,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconChevronDown, IconRefresh, IconSquareX, IconX } from '@tabler/icons-react';

/** Icons an mjlab GUI can ask for; the rest of tabler is unbundled, so goes undrawn. */
const COMMAND_BUTTON_ICONS: Record<string, typeof IconSquareX> = {
  'square-x': IconSquareX,
};
import type { SplatConfig } from '../core/scene/splat';
import { MJSWAN_VERSION, GITHUB_CONTRIBUTORS, type Contributor } from '../Version';
import { aboutButton } from './ControlPanel.css';
import { CreditsPanel, type SceneCredits } from './CreditsPanel';
import FloatingPanel from './FloatingPanel';
import { MdpSection, type MdpHandlers } from './MdpSection';
import { LabeledInput } from './LabeledInput';
import { CommandSection } from './CommandSection';
import { CameraFeedsSection } from './CameraFeedsSection';
import { GraphicsSection } from './GraphicsSection';
import { SkyboxSection } from './SkyboxSection';
import { SafetySection } from './SafetySection';
import { SmartControlSection } from './SmartControlSection';
import { FsmSection } from './FsmSection';
import type { V038ControlsBinding } from '../teleop/useV038Controller';
import type { SkyboxMenu } from '../teleop/useSkyboxes';
import { InteractionSection } from './InteractionSection';
import { WebXrSection } from './WebXrSection';
import { SliderRow } from './SliderRow';
import { SplatSection } from './SplatSection';
import { ViewerGuiSection, type ViewerGuiBinding } from './ViewerGuiSection';
import VIEWER_GUI_PATHS from './viewer_gui_bindings.json';
import { isEditableElement } from '../teleop/keys';
import { crawlLimits } from '../teleop/crawlLimits';
import type { ViewerGuiNode } from '../manifest';
import type {
  CommandDescriptor,
  CameraFeedDescriptor,
  DebugVisDescriptor,
  EventDescriptor,
  GraphicsAvailable,
  GraphicsInput,
  GraphicsSettings,
  HandTrackingDescriptor,
  MdpState,
  InteractionModeDescriptor,
  InteractionModeId,
  XrSessionDescriptor,
  XrSessionId,
} from '../engine';

export interface SelectOption {
  value: string;
  label: string;
}

interface ControlPanelProps {
  skybox?: SkyboxMenu;
  v038?: V038ControlsBinding | null;
  showTeleopHud?: boolean;
  onShowTeleopHudChange?: (show: boolean) => void;
  groundFriction?: number;
  onGroundFrictionChange?: (mu: number) => void;
  reference?: { enabled: boolean; names: string[]; selected: string | null; playing: boolean;
    onEnable: (enabled: boolean) => void; onSelect: (name: string | null) => void; onPlaying: (playing: boolean) => void };
  visible: boolean;
  onVisibleChange: (visible: boolean) => void;
  projects: SelectOption[];
  projectValue: string | null;
  projectLabel: string;
  onProjectChange: (value: string | null) => void;
  scenes: SelectOption[];
  sceneValue: string | null;
  onSceneChange: (value: string | null) => void;
  splats: SelectOption[];
  splatSection?: boolean;
  splatValue: string | null;
  onSplatChange: (value: string | null) => void;
  /** Splat config from the current scene (null if no splat), used for dev-mode calibration. */
  splatConfig?: SplatConfig | null;
  /** Dev-mode: update splat calibration (scale, x/y/z offsets, roll/pitch/yaw) live. */
  onCalibrateSplat?: (scale: number, xOffset: number, yOffset: number, zOffset: number, roll: number, pitch: number, yaw: number) => void;
  /** Load a splat from an arbitrary .spz URL. Returns true on success, false on failure. */
  onSplatUrlLoad?: (url: string) => Promise<boolean>;
  policies: SelectOption[];
  policyValue: string | null;
  onPolicyChange: (value: string | null) => void;
  motions: ComboboxData;
  motionValue: string | null;
  onMotionChange: (value: string | null) => void;
  skins: SelectOption[];
  skinValue: string | null;
  onSkinChange: (value: string | null) => void;
  skinBeside: boolean;
  onSkinEnabledChange: (enabled: boolean) => void;
  onSkinBesideChange: (enabled: boolean) => void;
  /** Whether command controls are enabled */
  commandsEnabled?: boolean;
  /** Command descriptors from the engine state snapshot. */
  commands: CommandDescriptor[];
  /** Current command values keyed by descriptor id. */
  commandValues: Record<string, number>;
  /** Write a slider/checkbox command value (engine.commands.set). */
  onCommandChange: (id: string, value: number) => void;
  /** Press a button command (engine.commands.trigger). */
  onCommandTrigger?: (id: string) => void;
  /** Event controls, read only for the manual terms a `disabled_when` schedule holds off. */
  events?: EventDescriptor[];
  /** The MDP's terminations and events (engine.state.mdp). */
  mdp?: MdpState;
  mdpHandlers?: MdpHandlers;
  /** Drawings to toggle: command terms, raycast sensors, reward terms. */
  debugVis?: DebugVisDescriptor[];
  /** Show or hide one drawing (engine.debugVis.set). */
  onDebugVisChange?: (id: string, enabled: boolean) => void;
  /** mjlab's Debug Viz "Enabled", over every drawing's own checkbox. */
  debugVisEnabled?: boolean;
  /** engine.debugVis.setEnabled. */
  onDebugVisEnabledChange?: (enabled: boolean) => void;
  /** The policy's camera sensors (engine state's `cameraFeeds`); empty, no section. */
  cameraFeeds?: CameraFeedDescriptor[];
  /** engine.cameraFeeds.attach. */
  onCameraFeedAttach?: (id: string, canvas: HTMLCanvasElement) => () => void;
  /** engine.cameraFeeds.setFrustum. */
  onCameraFrustumChange?: (id: string, shown: boolean) => void;
  /** mjlab's viewer Scene section as the build recorded it; absent, no section. */
  viewerGui?: ViewerGuiNode[];
  /** engine state's `camera`, for the Scene section's Camera folder. */
  camera?: { tracking: boolean; fovy: number };
  onCameraTrackingChange?: (enabled: boolean) => void;
  onCameraFovyChange?: (fovy: number) => void;
  /** engine state's `graphics`, and the scene's own, which Reset returns to. */
  graphics?: GraphicsSettings;
  sceneGraphics?: GraphicsSettings;
  /** engine state's `graphicsAvailable`. */
  graphicsAvailable?: GraphicsAvailable;
  /** engine.graphics.set. */
  onGraphicsChange?: (input: GraphicsInput) => void;
  /** engine.graphics.reset. */
  onGraphicsReset?: () => void;
  /** Reset the simulation (engine.reset). */
  onReset?: () => void;
  /** Pointer modes the viewer offers, as the engine reports them. */
  interactions?: InteractionModeDescriptor[];
  interactionMode?: InteractionModeId;
  interactionParams?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  onInteractionModeChange?: (mode: InteractionModeId) => void;
  onInteractionParamChange?: (mode: InteractionModeId, name: string, value: number) => void;
  /** WebXR sessions this device can start; the section is absent when there are none. */
  xrSessions?: XrSessionDescriptor[];
  handTracking?: HandTrackingDescriptor | null;
  onXrSessionPress?: (id: XrSessionId, active: boolean) => void;
  onHandTrackingChange?: (enabled: boolean) => void;
  /** The scene in view's third-party components and the work's license, for About. */
  credits: SceneCredits;
}

/**
 * Format group name for display (e.g., "velocity" -> "Velocity")
 */
function formatGroupName(groupName: string): string {
  return groupName
    .split('_')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/** One command's slider, preceded by its "Max" companion — the order mjlab declares. */
function SliderControl({
  command,
  value,
  onChange,
  disabled,
  enabledWhenValue,
  limit,
}: {
  command: CommandDescriptor;
  value: number;
  onChange: (id: string, value: number) => void;
  disabled?: boolean;
  enabledWhenValue?: number;
  limit?: readonly [number, number];
}) {
  const dependencyDisabled = command.enabledWhen !== undefined && (enabledWhenValue ?? 0) < 0.5;
  const isDisabled = disabled || dependencyDisabled;

  // A companion "Max <label>" slider, when the build asked for one.
  // Presentational only: it rescales how far *this* slider can be dragged and is
  // never sent to the engine, matching mjlab's play GUI. Symmetric around zero.
  const range = command.adjustableRange;
  const [reach, setReach] = useState(range?.default ?? 0);
  // `min`/`max` are declared optional because they are slider-only; a slider has them.
  const min = Math.max(range ? -reach : (command.min ?? 0), limit?.[0] ?? -Infinity);
  const max = Math.min(range ? reach : (command.max ?? 1), limit?.[1] ?? Infinity);

  // Narrowing the reach past the current value would leave the thumb outside the
  // track, so bring the command with it rather than showing a stale position.
  useEffect(() => {
    const clamped = Math.max(min, Math.min(max, value));
    if (clamped !== value) onChange(command.id, clamped);
  }, [min, max, value, command.id, onChange]);

  return (
    <>
      {range && (
        <SliderRow
          id={`${command.id}:max`}
          label={range.label ?? `Max ${command.label}`}
          value={reach}
          min={range.min}
          max={limit === undefined ? range.max : Math.min(range.max, Math.max(-limit[0], limit[1]))}
          step={range.step}
          onChange={setReach}
          disabled={isDisabled}
        />
      )}
      <SliderRow
        id={command.id}
        label={command.label}
        value={value}
        min={min}
        max={max}
        step={command.step}
        onChange={(next) => onChange(command.id, next)}
        disabled={isDisabled}
      />
    </>
  );
}

function CheckboxControl({
  command,
  value,
  onChange,
  disabled,
}: {
  command: CommandDescriptor;
  value: number;
  onChange: (id: string, value: number) => void;
  disabled?: boolean;
}) {
  return (
    <LabeledInput id={command.id} label={command.label}>
      <Checkbox
        id={command.id}
        checked={value >= 0.5}
        onChange={(event) => onChange(command.id, event.currentTarget.checked ? 1.0 : 0.0)}
        size="xs"
        disabled={disabled}
      />
    </LabeledInput>
  );
}

function GatePostureButton({ command, value, onChange, disabled }: {
  command: CommandDescriptor;
  value: number;
  onChange: (id: string, value: number) => void;
  disabled?: boolean;
}) {
  const [status, setStatus] = useState<{ target: number; phase: number; stage?: string; notice?: string }>({ target: 1, phase: 1 });
  const [pending, setPending] = useState(false);
  const expected = useRef<number | null>(null);
  useEffect(() => {
    const update = (event: Event) => {
      const detail = (event as CustomEvent<typeof status>).detail;
      const { target, phase, stage } = detail;
      if (expected.current !== null && target !== expected.current && stage !== 'cancelled') return;
      setStatus((previous) => ({ ...detail, notice: detail.notice ?? previous.notice }));
      if (Math.abs(target - phase) < 1e-6) {
        expected.current = null;
        setPending(false);
      }
    };
    const reset = () => {
      expected.current = null;
      setPending(false);
      setStatus({ target: 1, phase: 1 });
    };
    window.addEventListener('pikachu-gate-progress', update);
    window.addEventListener('pikachu-gate-reset', reset);
    return () => {
      window.removeEventListener('pikachu-gate-progress', update);
      window.removeEventListener('pikachu-gate-reset', reset);
    };
  }, []);
  const moving = pending || Math.abs(status.target - status.phase) >= 1e-6;
  const progress = status.target === 0 ? 1 - status.phase : status.phase;
  const label = (moving ? status.target : value) >= 0.5 ? '切换四足' : '切换双足';
  const transitionLabel = status.target === 0 ? '切换四足' : '切换双足';
  return (
    <Box px="xs" pb="0.5em">
      <Button fullWidth size="sm" disabled={disabled || moving}
        aria-label={moving ? transitionLabel : label}
        style={{ position: 'relative', overflow: 'hidden', background: '#285377', color: 'white', opacity: 1 }}
        onClick={() => {
          const target = value >= 0.5 ? 0 : 1;
          expected.current = target;
          setStatus({ target, phase: value >= 0.5 ? 1 : 0 });
          setPending(true);
          onChange(command.id, target);
        }}>
        {moving && <span aria-hidden="true" style={{ position: 'absolute', inset: 0, width: `${progress * 100}%`, background: '#4d9ee4', transition: 'width 80ms linear' }} />}
        <span style={{ position: 'relative' }}>{status.stage === 'braking' ? '正在减速，站稳后切换四足' : moving ? `${transitionLabel} ${Math.round(progress * 100)}%` : label}</span>
      </Button>
      {status.notice && <Text size="xs" c="orange" role="status" mt="xs">{status.notice}</Text>}
    </Box>
  );
}

function ControlPanel(props: ControlPanelProps) {
  const {
    reference,
    visible,
    onVisibleChange,
    projects,
    projectValue,
    projectLabel,
    onProjectChange,
    scenes,
    sceneValue,
    onSceneChange,
    splats,
    splatSection = false,
    splatValue,
    onSplatChange,
    splatConfig,
    onCalibrateSplat,
    onSplatUrlLoad,
    policies,
    policyValue,
    onPolicyChange,
    motions,
    motionValue,
    onMotionChange,
    skins,
    skinValue,
    onSkinChange,
    skinBeside,
    onSkinEnabledChange,
    onSkinBesideChange,
    commandsEnabled = false,
    commands,
    commandValues,
    onCommandChange,
    onCommandTrigger,
    events = [],
    mdp,
    mdpHandlers,
    debugVis = [],
    onDebugVisChange,
    debugVisEnabled = true,
    onDebugVisEnabledChange,
    cameraFeeds = [],
    onCameraFeedAttach,
    onCameraFrustumChange,
    viewerGui,
    camera,
    onCameraTrackingChange,
    onCameraFovyChange,
    graphics,
    sceneGraphics,
    graphicsAvailable,
    onGraphicsChange,
    onGraphicsReset,
    onReset,
    interactions = [],
    interactionMode = 'pull',
    interactionParams = {},
    onInteractionModeChange,
    onInteractionParamChange,
    xrSessions = [],
    handTracking = null,
    onXrSessionPress,
    onHandTrackingChange,
    credits,
  } = props;

  const [aboutModalOpened, { open: openAbout, close: closeAbout, toggle: toggleAbout }] =
    useDisclosure(false);
  const [splatSearchValue, setSplatSearchValue] = useState('');
  const [splatUrlError, setSplatUrlError] = useState<string | null>(null);
  const [customSplatActive, setCustomSplatActive] = useState(false);
  const [buildDate] = useState(() => {
    const timestamp = document.querySelector<HTMLMetaElement>('meta[name="mjswan-build-date"]')?.content;
    if (!timestamp) return null;
    return {
      timestamp,
      label: new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
      }).format(new Date(timestamp)),
    };
  });

  const handleSplatKeyDown = useCallback(async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || !onSplatUrlLoad) return;
    const trimmed = splatSearchValue.trim();
    if (splats.some(s => s.label === trimmed || s.value === trimmed)) return;
    if (!trimmed.toLowerCase().endsWith('.spz')) {
      setSplatUrlError('URL must end with .spz');
      return;
    }
    const ok = await onSplatUrlLoad(trimmed);
    if (ok) {
      setSplatUrlError(null);
      setCustomSplatActive(true);
    } else {
      setSplatUrlError('File not found at the specified URL');
    }
  }, [onSplatUrlLoad, splatSearchValue, splats]);

  // Command groups derived from the engine-supplied descriptors.
  const commandGroups = Array.from(new Set(commands.map((c) => c.group)));

  // Keyed by recorded path; `tests/test_mjlab_gui.py` holds each to mjlab's declaration.
  const viewerBindings: Record<string, ViewerGuiBinding> = {};
  if (camera && onCameraTrackingChange) {
    viewerBindings[VIEWER_GUI_PATHS.track_camera] = {
      value: camera.tracking,
      onChange: (value) => onCameraTrackingChange(Boolean(value)),
    };
  }
  if (camera && onCameraFovyChange) {
    viewerBindings[VIEWER_GUI_PATHS.fov] = {
      value: camera.fovy,
      onChange: (value) => onCameraFovyChange(Number(value)),
    };
  }
  if (onDebugVisEnabledChange) {
    viewerBindings[VIEWER_GUI_PATHS.debug_vis_enabled] = {
      value: debugVisEnabled,
      onChange: (value) => onDebugVisEnabledChange(Boolean(value)),
    };
  }

  const handleReset = useCallback(() => {
    onReset?.();
  }, [onReset]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return;
      }

      const key = event.key.toLowerCase();
      if (key !== 'c' && key !== 'z' && key !== 'r' && key !== 'i') {
        return;
      }

      const target = event.target instanceof Element ? event.target : document.activeElement;
      if (isEditableElement(target)) {
        return;
      }

      event.preventDefault();
      if (key === 'c' || key === 'z') {
        onVisibleChange(!visible);
      } else if (key === 'i') {
        toggleAbout();
      } else {
        handleReset();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [visible, onVisibleChange, handleReset, toggleAbout]);

  const getCommandsForGroup = (groupName: string): CommandDescriptor[] => {
    // Declaration order, so a `Zero` button lands under the sliders it zeroes.
    return commands.filter(
      (cmd) =>
        cmd.group === groupName &&
        (cmd.type === 'slider' || cmd.type === 'checkbox' || cmd.type === 'button')
    );
  };

  // Only show panel if we have data to display
  if (!projects.length && !scenes.length && !policies.length) {
    return null;
  }

  const base = import.meta.env.BASE_URL || '/';
  const about = (
    <Stack gap="md" align="center">
      <Text size="sm" c="dimmed">MuJoco Simulation on WebAssembly with Neural networks</Text>
      <Divider w="100%" />
      <Box>
        <Anchor href="https://github.com/ttktjmt/mjswan" target="_blank" style={{ fontWeight: '600' }}>
          GitHub
        </Anchor>
        &nbsp;&nbsp;&bull;&nbsp;&nbsp;
        <Anchor href="https://mjswan.readthedocs.io" target="_blank" style={{ fontWeight: '600' }}>
          Documentation
        </Anchor>
        &nbsp;&nbsp;&bull;&nbsp;&nbsp;
        <Anchor href="https://mjswan.com" target="_blank" style={{ fontWeight: '600' }}>
          Platform
        </Anchor>
      </Box>
      <Divider w="100%" />
      <Box
        style={{
          textAlign: 'left',
          maxHeight: '120px',
          overflowY: 'auto',
          lineHeight: '1',
          fontSize: '0.8rem',
          opacity: '0.75',
        }}
        px="md"
      >
        Thanks to our contributors! <br />
        {GITHUB_CONTRIBUTORS.map((contributor: Contributor, index: number) => (
          <span key={contributor.login}>
            <Anchor
              href={contributor.html_url}
              target="_blank"
              style={{ textDecoration: 'none', fontSize: '0.75rem' }}
            >
              {contributor.login}
            </Anchor>
            {index < GITHUB_CONTRIBUTORS.length - 1 && ', '}
          </span>
        ))}
      </Box>
    </Stack>
  );

  return (
    <>
    <Modal
      opened={aboutModalOpened}
      onClose={closeAbout}
      size="lg"
      title={null}
      centered
      styles={{ body: { textAlign: 'center' } }}
    >
      <Stack gap="md" align="center">
        <Image src={`${base}logo.svg`} style={{ width: '8em', height: 'auto' }} />
        <Text size="xl" fw={700}>powered by mjswan</Text>
        <Text size="sm" c="dimmed">version {MJSWAN_VERSION}</Text>
        <Tabs defaultValue="about" keepMounted={false} w="100%">
          <Tabs.List justify="center">
            <Tabs.Tab value="about">About</Tabs.Tab>
            <Tabs.Tab value="credits">Credits</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="about" pt="md">
            {about}
          </Tabs.Panel>
          <Tabs.Panel value="credits" pt="xs" style={{ textAlign: 'left' }}>
            <CreditsPanel {...credits} />
          </Tabs.Panel>
        </Tabs>
      </Stack>
    </Modal>
    <FloatingPanel
      width="24rem"
      visible={visible}
      onVisibleChange={onVisibleChange}
      hiddenButtonTooltip="Show controls (C or Z)"
    >
      <FloatingPanel.Handle>
        <Tooltip label={`mjswan ${MJSWAN_VERSION}`}>
          <Box
            component="a"
            className={aboutButton}
            onClick={(e) => { e.stopPropagation(); openAbout(); }}
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            style={{ position: "absolute", cursor: "pointer", display: "flex", top: "0.6em", left: "0.7em" }}
          >
            <Image src={`${base}logo.svg`} style={{ width: "1.2em", height: "auto" }} />
          </Box>
        </Tooltip>
        <div style={{ width: "1.1em" }} />
        <FloatingPanel.HideWhenCollapsed>
          <Box
            px="xs"
            style={{
              flexGrow: 1,
              letterSpacing: "-0.5px",
              display: "flex",
              alignItems: "center",
              gap: "0.5em",
            }}
            pt="0.1em"
          >
            <span
              style={{
                minWidth: 0,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {projectLabel}
            </span>
            {projects.length > 1 && (
              <Menu position="bottom-start" offset={5}>
                <Menu.Target>
                  <Box
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onTouchStart={(e) => e.stopPropagation()}
                    style={{
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      flexShrink: 0,
                    }}
                  >
                    <IconChevronDown size={16} />
                  </Box>
                </Menu.Target>
                <Menu.Dropdown onClick={(e) => e.stopPropagation()}>
                  {projects.map((project) => (
                    <Menu.Item
                      key={project.value}
                      onClick={(e) => {
                        e.stopPropagation();
                        onProjectChange(project.value);
                      }}
                      style={{
                        fontWeight: project.value === projectValue ? 600 : 400,
                        backgroundColor:
                          project.value === projectValue
                            ? "rgba(34, 139, 230, 0.1)"
                            : undefined,
                      }}
                    >
                      {project.label}
                    </Menu.Item>
                  ))}
                </Menu.Dropdown>
              </Menu>
            )}
          </Box>
        </FloatingPanel.HideWhenCollapsed>
        <FloatingPanel.HideWhenExpanded>
          <Box px="xs" style={{ flexGrow: 1, letterSpacing: "-0.5px" }} pt="0.1em">
            {projectLabel}
          </Box>
        </FloatingPanel.HideWhenExpanded>
        <Tooltip label="Hide controls (C)">
          <ActionIcon
            variant="subtle"
            color="gray"
            size="sm"
            aria-label="Hide controls"
            onClick={(event) => {
              event.stopPropagation();
              onVisibleChange(false);
            }}
            onMouseDown={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
          >
            <IconX size={14} />
          </ActionIcon>
        </Tooltip>
      </FloatingPanel.Handle>
      <FloatingPanel.Contents>
        <Box pt="0.375em">
          {projects.length > 1 && projects.every((project) => project.label.startsWith('Pikachu ')) && (
            <LabeledInput id="robot-version-select" label="Robot version">
              <Select id="robot-version-select" data={projects} value={projectValue}
                onChange={onProjectChange} allowDeselect={false} size="xs" />
            </LabeledInput>
          )}
          {scenes.length > 0 && (
            <LabeledInput id="scene-select" label="Scene">
              <Select
                id="scene-select"
                disabled={reference?.enabled}
                placeholder="Select scene"
                data={scenes}
                value={sceneValue}
                onChange={onSceneChange}
                size="xs"
                radius="xs"
                searchable
                clearable={false}
                styles={{
                  input: { minHeight: '1.625rem', height: '1.625rem', padding: '0.5em' },
                }}
                comboboxProps={{ zIndex: 1000 }}
              />
            </LabeledInput>
          )}

          {(splats.length > 0 || splatSection) && (
            <LabeledInput id="splat-select" label="Splat">
              <Tooltip label={splatUrlError ?? ''} color="red" position="bottom" opened={splatUrlError !== null} withArrow>
                <Select
                  id="splat-select"
                  placeholder={onSplatUrlLoad !== undefined ? 'Select splat or paste .spz URL' : 'Select splat'}
                  data={splats}
                  value={splatValue}
                  onChange={(val) => { onSplatChange(val); setSplatUrlError(null); setCustomSplatActive(false); }}
                  searchable={onSplatUrlLoad !== undefined}
                  searchValue={splatSearchValue}
                  onSearchChange={(val) => { setSplatSearchValue(val); if (val) setSplatUrlError(null); }}
                  onKeyDown={handleSplatKeyDown}
                  size="xs"
                  radius="xs"
                  clearable
                  styles={{
                    input: { minHeight: '1.625rem', height: '1.625rem', padding: '0.5em' },
                  }}
                  comboboxProps={{ zIndex: 1000 }}
                />
              </Tooltip>
            </LabeledInput>
          )}

          {/* Splat controls — when splat.control === true and splat is selected, or a custom URL splat is active */}
          {((splatConfig?.control && splatValue !== null) || customSplatActive) && onCalibrateSplat && (
            <SplatSection
              scale={splatConfig?.scale ?? 1.0}
              xOffset={splatConfig?.xOffset ?? 0.0}
              yOffset={splatConfig?.yOffset ?? 0.0}
              zOffset={splatConfig?.zOffset ?? 0.0}
              roll={splatConfig?.roll ?? 0.0}
              pitch={splatConfig?.pitch ?? 0.0}
              yaw={splatConfig?.yaw ?? 0.0}
              onCalibrate={onCalibrateSplat}
            />
          )}

          {policies.length > 0 && (
            <LabeledInput id="policy-select" label="Policy">
              <Select
                id="policy-select"
                disabled={reference?.enabled}
                placeholder="Select policy"
                data={policies}
                value={policyValue}
                onChange={onPolicyChange}
                size="xs"
                radius="xs"
                searchable
                clearable
                styles={{
                  input: { minHeight: '1.625rem', height: '1.625rem', padding: '0.5em' },
                }}
                comboboxProps={{ zIndex: 1000 }}
              />
            </LabeledInput>
          )}

          {motions.length > 0 && (
            <LabeledInput id="motion-select" label="Motion">
              <Select
                id="motion-select"
                placeholder="Select motion"
                data={motions}
                value={motionValue}
                onChange={onMotionChange}
                size="xs"
                radius="xs"
                searchable
                clearable
                styles={{
                  input: { minHeight: '1.625rem', height: '1.625rem', padding: '0.5em' },
                }}
                comboboxProps={{ zIndex: 1000 }}
              />
            </LabeledInput>
          )}

          {skins.length > 0 && (
            <>
            <LabeledInput id="skin-select" label="Skin">
              <Select
                id="skin-select"
                placeholder="Select skin"
                data={skins}
                value={skinValue}
                onChange={onSkinChange}
                size="xs"
                radius="xs"
                searchable
                clearable
                styles={{
                  input: { minHeight: '1.625rem', height: '1.625rem', padding: '0.5em' },
                }}
                comboboxProps={{ zIndex: 1000 }}
              />
            </LabeledInput>
            <LabeledInput id="skin-enabled" label="Show skin">
              <Checkbox id="skin-enabled" size="xs" checked={skinValue !== null} onChange={(event) => onSkinEnabledChange(event.currentTarget.checked)} />
            </LabeledInput>
            <LabeledInput id="skin-beside" label="Side by side">
              <Checkbox id="skin-beside" size="xs" checked={skinBeside && skinValue !== null} disabled={skinValue === null} onChange={(event) => onSkinBesideChange(event.currentTarget.checked)} />
            </LabeledInput>
            </>
          )}

          {/* Command Groups - only show if there are commands */}
          {commandGroups.length > 0 && commands.some(cmd => cmd.type === 'slider' || cmd.type === 'checkbox' || cmd.type === 'button') && (
            <CommandSection label="Commands" expandByDefault={true}>
              {commandGroups.map((groupName) => {
                const groupCommands = getCommandsForGroup(groupName);
                if (groupCommands.length === 0) return null;

                return (
                  <CommandSection
                    key={groupName}
                    label={formatGroupName(groupName)}
                    expandByDefault={true}
                  >
                    {groupCommands.map((command) => {
                      if (command.type === 'checkbox') {
                        if (command.id === 'posture:biped' && command.label === 'Biped (off: crawl)') {
                          return <GatePostureButton key={command.id} command={command}
                            value={commandValues[command.id] ?? 1} onChange={onCommandChange}
                            disabled={!commandsEnabled} />;
                        }
                        return (
                          <CheckboxControl
                            key={command.id}
                            command={command}
                            value={commandValues[command.id] ?? 0}
                            onChange={onCommandChange}
                            disabled={!commandsEnabled}
                          />
                        );
                      }
                      if (command.type === 'button') {
                        const Icon = command.icon ? COMMAND_BUTTON_ICONS[command.icon] : undefined;
                        return (
                          <Box key={command.id} px="xs" pb="0.5em">
                            <Button
                              size="sm"
                              fullWidth
                              style={{ height: '2em' }}
                              leftSection={Icon ? <Icon size="1em" /> : undefined}
                              onClick={() => onCommandTrigger?.(command.id)}
                              disabled={!commandsEnabled || !onCommandTrigger}
                            >
                              {command.label}
                            </Button>
                          </Box>
                        );
                      }
                      if (command.type !== 'slider') {
                        return null;
                      }
                      return (
                        <SliderControl
                          key={command.id}
                          command={command}
                          value={commandValues[command.id] ?? 0}
                          onChange={onCommandChange}
                          disabled={!commandsEnabled}
                          limit={command.group === 'twist' && commands.some(c => c.id === 'posture:biped' && c.label === 'Biped (off: crawl)') && (commandValues['posture:biped'] ?? 1) < 0.5 ? crawlLimits(projectValue) : undefined}
                          enabledWhenValue={
                            command.enabledWhen
                              ? commandValues[`${command.group}:${command.enabledWhen}`]
                              : undefined
                          }
                        />
                      );
                    })}
                  </CommandSection>
                );
              })}
            </CommandSection>
          )}

          {/* mjlab's Scene section, as the build recorded its declaration. */}
          {viewerGui && viewerGui.length > 0 && (
            <ViewerGuiSection
              nodes={viewerGui}
              bindings={viewerBindings}
              debugVis={debugVis}
              onDebugVisChange={(id, enabled) => onDebugVisChange?.(id, enabled)}
            />
          )}

          {/* Below Scene, as mjlab's viewer adds it. */}
          {cameraFeeds.length > 0 && onCameraFeedAttach && onCameraFrustumChange && (
            <CameraFeedsSection
              feeds={cameraFeeds}
              onAttach={onCameraFeedAttach}
              onFrustumChange={onCameraFrustumChange}
            />
          )}

          {mdp && mdpHandlers && mdp.terminations.length + mdp.events.length > 0 && (
            <MdpSection
              mdp={mdp}
              gated={new Set(events.filter((e) => e.kind === 'manual' && !e.armed).map((e) => e.name))}
              handlers={mdpHandlers}
            />
          )}

          {graphics && sceneGraphics && onGraphicsChange && onGraphicsReset && (
            <GraphicsSection
              graphics={graphics}
              sceneGraphics={sceneGraphics}
              available={graphicsAvailable}
              onChange={onGraphicsChange}
              onReset={onGraphicsReset}
            />
          )}

          {/* V038 Pilot: Display toggles, Safety, Smart Control, and FSM */}
          {props.v038 && (
            <>
              <CommandSection label="悬浮窗显示" expandByDefault={false}>
                <Stack gap={6} px={10} py={4}>
                  {props.onShowTeleopHudChange && (
                    <Checkbox
                      size="xs"
                      label="左上角快捷键提示"
                      checked={Boolean(props.showTeleopHud)}
                      onChange={(e) => props.onShowTeleopHudChange!(e.currentTarget.checked)}
                    />
                  )}
                  <Checkbox
                    size="xs"
                    label="左上角状态机悬浮窗"
                    checked={props.v038.showFloatingFsm}
                    onChange={(e) => props.v038!.setShowFloatingFsm(e.currentTarget.checked)}
                  />
                  <Checkbox
                    size="xs"
                    label="左上角安全监看悬浮窗"
                    checked={props.v038.showFloatingSafety}
                    onChange={(e) => props.v038!.setShowFloatingSafety(e.currentTarget.checked)}
                  />
                </Stack>
              </CommandSection>
              <SafetySection
                safety={props.v038.snapshot.safety}
                showFloatingWatch={props.v038.showFloatingSafety}
                onShowFloatingWatchChange={props.v038.setShowFloatingSafety}
                onEnabledChange={(en) => props.v038!.controller.setSafetyEnabled(en)}
                onManualDamping={() => props.v038!.controller.requestManualDamping()}
                onRestart={() => props.v038!.controller.restartSimulation()}
              />
              <SmartControlSection
                fsm={props.v038.snapshot.fsm}
                latched={props.v038.snapshot.safety.latched}
                onAutoIdleChange={(en) => props.v038!.controller.setAutoIdle(en)}
                onAutoRecoveryChange={(en) => props.v038!.controller.setAutoRecovery(en)}
                onStartupBiped={() => props.v038!.controller.requestStartup('biped')}
                onStartupCrawl={() => props.v038!.controller.requestStartup('crawl')}
                onShutdown={() => props.v038!.controller.requestShutdown()}
                onRecovery={() => props.v038!.controller.requestRecovery(true)}
                onGetup={() => props.v038!.controller.requestGetup()}
                onRequestMotion={(g, idx) => props.v038!.controller.requestMotion(g, idx)}
              />
              <FsmSection
                fsm={props.v038.snapshot.fsm}
                showFloatingFsm={props.v038.showFloatingFsm}
                onShowFloatingFsmChange={props.v038.setShowFloatingFsm}
              />
              {props.groundFriction !== undefined && props.onGroundFrictionChange && (
                <CommandSection label="地面 · 摩擦力" expandByDefault>
                  <Stack gap={4} px={10} py={4}>
                    <SliderRow
                      id="ground-friction"
                      label="地面摩擦系数 μ"
                      value={props.groundFriction}
                      min={0.2}
                      max={2}
                      step={0.01}
                      onChange={props.onGroundFrictionChange}
                    />
                    <Text size="xs" c="dimmed" style={{ fontSize: '0.7rem' }}>
                      越小越滑，越大越抓地（范围 0.20~2.00），重置后保留。
                    </Text>
                  </Stack>
                </CommandSection>
              )}
            </>
          )}

          {/* Scene-level, so below the policy's controls and above the reset. */}
          {props.skybox && <SkyboxSection skybox={props.skybox} />}
          {onInteractionModeChange && onInteractionParamChange && (
            <InteractionSection
              modes={interactions}
              mode={interactionMode}
              params={interactionParams}
              onModeChange={onInteractionModeChange}
              onParamChange={onInteractionParamChange}
            />
          )}

          {onXrSessionPress && onHandTrackingChange && (
            <WebXrSection
              sessions={xrSessions}
              handTracking={handTracking}
              onSessionPress={onXrSessionPress}
              onHandTrackingChange={onHandTrackingChange}
            />
          )}

          {buildDate && (
            <Text component="time" dateTime={buildDate.timestamp} data-testid="build-date"
              size="xs" c="dimmed" ta="center" px="xs" pb="xs">
              Build date: {buildDate.label} (UTC+8)
            </Text>
          )}
          <Divider mb="xs" mx="xs" />
          <Box px="xs" pb="xs">
            <Button
              variant="light"
              color="red"
              size="sm"
              fullWidth
              style={{ height: '2em' }}
              leftSection={<IconRefresh size={14} />}
              onClick={handleReset}
            >
              Reset
            </Button>
          </Box>
        </Box>
      </FloatingPanel.Contents>
    </FloatingPanel>
    </>
  );
}

export default ControlPanel;
