import styled from 'styled-components/macro'

export const Disclosures = styled.div`
  font-size: 14px;
  line-height: 1.5;
  min-width: 0;
  details {
    border-top: 1px solid var(--cow-color-border);
    overflow-wrap: anywhere;
  }
  summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 4px;
    font-weight: 550;
    cursor: pointer;
    list-style: none;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  summary::after {
    content: '';
    width: 7px;
    height: 7px;
    margin-right: 4px;
    border: solid currentColor;
    border-width: 0 1.5px 1.5px 0;
    transform: translateY(-2px) rotate(45deg);
  }
  details[open] summary::after {
    transform: translateY(2px) rotate(225deg);
  }
  summary:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: -2px;
    border-radius: 6px;
  }
  details[open] {
    padding-bottom: 12px;
  }
  dl {
    padding: 0 4px;
  }
  dt {
    color: var(--cow-color-text3);
  }
  label {
    margin-bottom: 8px;
  }
`
