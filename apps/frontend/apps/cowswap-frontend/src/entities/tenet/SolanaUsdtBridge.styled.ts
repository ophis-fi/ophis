import styled from 'styled-components/macro'

export const Bridge = styled.details`
  border: 1px solid var(--cow-color-border);
  border-radius: 14px;
  padding: 0 14px;
  margin: 6px 0;
  font-size: 14px;
  line-height: 1.5;
  min-width: 0;

  summary {
    cursor: pointer;
    padding: 12px 0;
    font-weight: 600;
  }
  label {
    display: grid;
    gap: 4px;
    flex: 1 1 120px;
    font-size: 13px;
  }
  select {
    min-height: 44px;
    padding: 0 8px;
    color: inherit;
    background: var(--cow-color-paper);
    border: 1px solid var(--cow-color-border);
    border-radius: 10px;
    font: inherit;
  }
  p {
    margin: 8px 0;
  }
  a {
    display: inline-block;
    padding: 10px 0 14px;
    font-weight: 600;
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
`

export const Networks = styled.div`
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 12px;
`
