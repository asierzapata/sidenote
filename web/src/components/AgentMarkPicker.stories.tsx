import { useState } from 'react'
import { expect, userEvent } from 'storybook/test'
import preview from '../../.storybook/preview'
import '../styles/agents.css'
import { AgentMarkPicker } from './AgentMarkPicker'
import type { AgentMarkColor, AgentMarkShape } from '../design-system/primitives/AgentMark/agent-marks'

const meta = preview.meta({ component: AgentMarkPicker })

function Demo() {
  const [color, setColor] = useState<AgentMarkColor>('blue')
  const [shape, setShape] = useState<AgentMarkShape>('circle')
  return (
    <div style={{ maxWidth: 360 }}>
      <AgentMarkPicker
        color={color}
        shape={shape}
        onColorChange={setColor}
        onShapeChange={setShape}
        onReset={() => {
          setColor('ink')
          setShape('circle')
        }}
      />
    </div>
  )
}

export const Default = meta.story({
  render: () => <Demo />,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('radio', { name: 'Purple' }))
    await expect(canvas.getByRole('radio', { name: 'Purple' })).toBeChecked()
    await userEvent.click(canvas.getByRole('radio', { name: 'Hexagon' }))
    await expect(canvas.getByRole('radio', { name: 'Hexagon' })).toBeChecked()
    await userEvent.click(canvas.getByRole('button', { name: 'Reset to default' }))
    await expect(canvas.getByRole('radio', { name: 'Ink' })).toBeChecked()
  },
})
