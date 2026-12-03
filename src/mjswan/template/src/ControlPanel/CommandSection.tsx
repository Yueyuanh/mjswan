import type { ReactNode } from 'react';
import { useDisclosure } from '@mantine/hooks';
import { Box, Collapse, Paper } from '@mantine/core';
import { IconChevronDown, IconChevronUp } from '@tabler/icons-react';

interface CommandSectionProps {
  label: string;
  expandByDefault?: boolean;
  children: ReactNode;
}

export function CommandSection({
  label,
  expandByDefault = true,
  children,
}: CommandSectionProps) {
  const [opened, { toggle }] = useDisclosure(expandByDefault);
  const ToggleIcon = opened ? IconChevronUp : IconChevronDown;

  return (
    <Paper className="glass-section" withBorder>
      <button
        type="button"
        className="glass-section-toggle"
        aria-expanded={opened}
        onClick={toggle}
      >
        <span>{label}</span>
        <ToggleIcon size={14} stroke={1.8} aria-hidden="true" />
      </button>
      <Collapse in={opened}>
        <Box className="glass-section-content">{children}</Box>
      </Collapse>
    </Paper>
  );
}
