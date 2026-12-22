import { UI } from '@cowprotocol/ui'

import styled from 'styled-components/macro'

export const Invoice = styled.label`
  display: grid;
  gap: 10px;
  min-width: 0;
  width: 100%;
  padding: 16px;
  border-radius: 16px;
  font-size: 14px;
  color: var(${UI.COLOR_TEXT});
  background: var(${UI.COLOR_PAPER_DARKER});
  input {
    width: 100%;
    min-width: 0;
    font: inherit;
    font-size: 1.25rem;
    font-weight: 500;
    color: inherit;
    text-overflow: ellipsis;
    background: transparent;
    padding: 0;
    border: 0;
  }
  input[aria-invalid='true'] {
    color: var(${UI.COLOR_DANGER});
  }
  small {
    color: var(${UI.COLOR_TEXT_OPACITY_70});
    line-height: 1.4;
  }
`

export const Provider = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  color: var(${UI.COLOR_TEXT_OPACITY_70});
  strong {
    color: var(${UI.COLOR_TEXT});
    font-weight: 500;
  }
`

export const Recovery = styled.button`
  display: block;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  border: none;
  padding: 6px;
  margin: 0 auto;
  cursor: pointer;
  &:hover {
    text-decoration: underline;
  }
`

export const Dialog = styled.dialog`
  background: var(${UI.COLOR_PAPER});
  color: var(${UI.COLOR_TEXT});
  width: min(460px, 94vw);
  max-height: 90dvh;
  border: 1px solid var(${UI.COLOR_BORDER});
  border-radius: 24px;
  padding: 22px;
  margin: auto;
  font-size: 15px;
  line-height: 1.45;
  overflow-wrap: anywhere;
  &::backdrop {
    background: #12142070;
  }
  &[open],
  fieldset,
  section,
  label,
  article {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
  section,
  article {
    border-radius: 16px;
    background: #8881;
    padding: 14px;
  }
  fieldset {
    margin: 0;
    border: 0;
    padding: 0;
    min-width: 0;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  label {
    gap: 4px;
  }
  textarea,
  input,
  select,
  button {
    font: inherit;
    color: inherit;
    background: var(${UI.COLOR_PAPER});
    border-radius: 12px;
    min-width: 0;
    padding: 10px;
    border: 1px solid #8886;
  }
  button {
    cursor: pointer;
    font-weight: 600;
  }
  button:hover {
    border-color: currentColor;
  }
  button:disabled {
    opacity: 0.55;
    cursor: default;
  }
  button[data-primary] {
    background: #202020;
    color: #fff;
  }
  p,
  h2,
  h3 {
    margin: 0;
  }
  code {
    user-select: all;
    font-size: 13px;
  }
  small {
    font-size: 13px;
  }
  [role='alert'] {
    border-left: 3px solid #ed9343;
    padding-left: 8px;
  }
`

export const Routes = styled.div`
  display: grid;
  width: 100%;
  gap: 8px;
  margin: 8px 0;
  padding: 12px;
  border-radius: 16px;
  background: var(${UI.COLOR_PAPER_DARKER});
  color: var(${UI.COLOR_TEXT});
  font-size: 13px;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
  > div + div {
    border-top: 1px solid var(${UI.COLOR_BORDER});
    padding-top: 8px;
  }
  > div > div {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 4px;
  }
  small {
    font-size: 12px;
    color: var(${UI.COLOR_TEXT_OPACITY_70});
  }
`
