import { useEffect, useRef, useState } from 'react';
import { Box, Button, Checkbox, Group, List, Modal, Text, Tooltip } from '@mantine/core';

import type { HandTrackingDescriptor, XrSessionDescriptor, XrSessionId } from '../engine';
import { CommandSection } from './CommandSection';
import { LabeledInput } from './LabeledInput';
import { XR_GUIDE } from '../teleop/xrGuide';

interface WebXrSectionProps {
  sessions: XrSessionDescriptor[];
  handTracking: HandTrackingDescriptor | null;
  /** Enter the session, or leave it while it runs. */
  onSessionPress: (id: XrSessionId, active: boolean) => void;
  onHandTrackingChange: (enabled: boolean) => void;
}

/** The hand switch applies at the next model build: a scene load, or entering a session. */
export function WebXrSection({ sessions, handTracking, onSessionPress, onHandTrackingChange }: WebXrSectionProps) {
  const vr = sessions.find((session) => session.id === 'vr');
  const detected = useRef(false);
  const [guideOpen, setGuideOpen] = useState(false);
  useEffect(() => {
    if (vr && !detected.current) {
      detected.current = true;
      setGuideOpen(true);
    }
  }, [vr]);
  if (sessions.length === 0) {
    return null;
  }
  return (
    <CommandSection key={vr ? 'vr' : 'ar'} label="WebXR" expandByDefault={Boolean(vr)}>
      <Modal opened={guideOpen} onClose={() => setGuideOpen(false)} title="VR 新手教程" centered size="lg"
        overlayProps={{ backgroundOpacity: 0.18, blur: 8 }}
        classNames={{ content: 'xr-guide-card', header: 'xr-guide-header', body: 'xr-guide-body' }}>
        <Box className="xr-guide-hero">
          <Text className="xr-guide-eyebrow">空间交互 · 准备就绪</Text>
          <Text className="xr-guide-heading">左手手背上的精灵球控制台</Text>
          <Text size="sm" c="dimmed" mt="xs">已检测到 VR 设备。抬起左手，让手背朝向自己，点击小精灵球展开；翻到掌心隐藏，翻回来恢复成小球。</Text>
        </Box>
        <List size="sm" spacing="xs" type="ordered">
          {XR_GUIDE.map((line) => <List.Item key={line}>{line}</List.Item>)}
        </List>
        <Text size="sm" c="dimmed" mt="lg">想推动或抱起机器人，请关闭 Enable Reference。进入 VR 后也能看到这份教程。</Text>
        <Group justify="flex-end" mt="md">
          <Button variant="subtle" onClick={() => setGuideOpen(false)}>我明白了</Button>
          <Button onClick={() => { setGuideOpen(false); onSessionPress('vr', false); }}>进入 VR</Button>
        </Group>
      </Modal>
      {handTracking && (
        <LabeledInput id="webxr:hands" label="Hand tracking">
          <Tooltip
            label={handTracking.reason ?? 'Not available in this scene.'}
            disabled={handTracking.available}
            withArrow
          >
            {/* A disabled input gets no pointer events, so the tooltip hangs off a wrapper. */}
            <span style={{ display: 'inline-flex' }}>
              <Checkbox
                id="webxr:hands"
                checked={handTracking.enabled}
                disabled={!handTracking.available}
                onChange={(event) => onHandTrackingChange(event.currentTarget.checked)}
                size="xs"
              />
            </span>
          </Tooltip>
        </LabeledInput>
      )}
      <Box px="xs" pb="0.5em">
        {vr && <Button size="compact-xs" variant="subtle" mb="xs" onClick={() => setGuideOpen(true)}>查看 VR 教程</Button>}
        <Group grow gap="xs">
          {sessions.map((session) => (
            <Button
              key={session.id}
              size="sm"
              style={{ height: '2em' }}
              onClick={() => onSessionPress(session.id, session.active)}
            >
              {session.label}
            </Button>
          ))}
        </Group>
      </Box>
    </CommandSection>
  );
}
