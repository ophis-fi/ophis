import { fireEvent, render, screen } from '@testing-library/react'

import { MAX_BACKUP_SIZE } from './bitcoinSwap.const'
import { WidgetBackup } from './WidgetBackup.container'

it('requires a matching exported copy before the widget can confirm a backup', async () => {
  const setSaved = jest.fn()
  const session = { backup: async (): Promise<string> => '{"data":"encrypted"}' }
  render(<WidgetBackup session={session} run={(fn) => void fn()} setSaved={setSaved} />)
  fireEvent.click(screen.getByText('Export encrypted backup'))
  const check = await screen.findByLabelText('Paste your saved copy to verify it')
  const exported = screen.getByDisplayValue('{"data":"encrypted"}')
  expect(check.getAttribute('maxlength')).toBe(String(MAX_BACKUP_SIZE))
  fireEvent.change(check, { target: { value: ' '.repeat(MAX_BACKUP_SIZE) + '{"data":"encrypted"}' } })
  expect(setSaved).toHaveBeenLastCalledWith(false)
  fireEvent.change(check, { target: { value: 'older order' } })
  expect(screen.getByRole('alert')).toBeTruthy()
  expect(setSaved).toHaveBeenLastCalledWith(false)
  fireEvent.change(check, { target: { value: '{"data":"encrypted"}' } })
  expect(setSaved).toHaveBeenLastCalledWith(true)
  expect(exported.isConnected).toBe(false)
})
