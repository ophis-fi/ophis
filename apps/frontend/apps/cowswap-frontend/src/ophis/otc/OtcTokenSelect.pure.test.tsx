import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { fireEvent, render, screen } from '@testing-library/react'

import { OTC_CURATED_TOKENS } from './otcTokenMeta'
import { OtcTokenSelect } from './OtcTokenSelect.pure'

import type { Address } from 'viem'

it('matches selected and disabled token addresses regardless of casing', () => {
  const [selected, disabled] = OTC_CURATED_TOKENS
  render(
    <I18nProvider i18n={i18n}>
      <OtcTokenSelect
        label="Choose token"
        value={{ ...selected, address: selected.address.toLowerCase() as Address }}
        disabledAddress={disabled.address.toLowerCase()}
        onSelect={jest.fn()}
      />
    </I18nProvider>,
  )
  fireEvent.keyDown(screen.getByRole('button'), { key: 'ArrowDown' })
  const selectedOption = screen.getByRole('menuitemradio', { name: new RegExp(selected.symbol) })
  const disabledOption = screen.getByRole('menuitemradio', { name: new RegExp(disabled.symbol) })
  expect(selectedOption.getAttribute('aria-checked')).toBe('true')
  expect(disabledOption.getAttribute('aria-disabled')).toBe('true')
})
