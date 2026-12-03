import { Box, Flex, Text } from "@mantine/core";
import React from "react";

interface LabeledInputProps {
  id?: string;
  label: string;
  children: React.ReactNode;
}

/** GUI input with a label horizontally placed to the left of it. */
export function LabeledInput({ id, label, children }: LabeledInputProps) {
  return (
    <Box className="glass-input-row" pb="0.5em" px="xs">
      <Flex align="center" style={{ minWidth: 0 }}>
        <Box
          pr="xs"
          style={{
            width: "6.5rem",
            flexShrink: 0,
            position: "relative",
          }}
        >
          <Text
            c="dimmed"
            style={{
              fontSize: "0.875em",
              fontWeight: 500,
              lineHeight: "1.375em",
              width: "100%",
              boxSizing: "content-box",
              overflowWrap: "anywhere",
            }}
          >
            <label htmlFor={id}>{label}</label>
          </Text>
        </Box>
        <Box style={{ flex: '1 1 0', minWidth: 0 }}>{children}</Box>
      </Flex>
    </Box>
  );
}
