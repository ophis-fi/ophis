import styled from 'styled-components/macro'

export const Panel = styled.aside`
  display: flex;
  flex-direction: column;
  min-height: 0;
  gap: 6px;
  padding: 8px;
  color: ${({ theme }) => theme.text1};
  background: ${({ theme }) => theme.paper};
  border-radius: 24px;
  box-shadow: var(--pro-shell-shadow);
  section {
    min-width: 0;
    background: ${({ theme }) => theme.paper};
    padding: 16px;
    border-radius: 18px;
    box-shadow: var(--pro-card-shadow);
  }
  h2 {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin: 0 0 12px;
    font-size: 13px;
    font-weight: 500;
    color: ${({ theme }) => theme.text4};
  }
  h2 small {
    font-size: 12px;
    font-weight: 400;
  }
  .selected-pair,
  .selected-pair span {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .selected-pair {
    justify-content: space-between;
    padding: 18px 4px;
  }
  .settlement-summary {
    display: flex;
    align-items: baseline;
    gap: 4px;
    flex-wrap: wrap;
    font-size: 12px;
  }
  .bid-amount {
    margin-left: auto;
    font-size: 12px;
    text-align: right;
  }
  .settlement-summary a,
  p a {
    color: inherit;
  }
  .auction-route {
    width: 100%;
    display: block;
    max-height: 150px;
  }
  .auction-route text {
    fill: ${({ theme }) => theme.text4};
    font-size: 7.5px;
    text-anchor: middle;
  }
  .auction-route .initial {
    fill: ${({ theme }) => theme.text1};
  }
  .auction-route .node {
    fill: ${({ theme }) => theme.bg2};
  }
  .auction-route .route-line {
    fill: none;
    stroke: ${({ theme }) => theme.text4};
    stroke-width: 1;
    opacity: 0.5;
  }
  .auction-route .particle {
    fill: currentColor;
  }
  @media (prefers-reduced-motion: reduce) {
    .particle {
      display: none;
    }
  }
  .solver-results {
    flex: 1 1 175px;
    min-height: 100px;
    overflow: auto;
    scrollbar-width: thin;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    display: flex;
    gap: 9px;
    align-items: center;
    min-height: 34px;
    font-size: 13px;
  }
  li > small {
    margin-left: auto;
    color: ${({ theme }) => theme.text4};
    font-size: 12px;
  }
  li > span:first-child {
    width: 24px;
    height: 24px;
    flex: none;
    border-radius: 50%;
    background: ${({ theme }) => theme.bg2};
    display: grid;
    place-items: center;
    font-size: 10px;
    font-weight: 600;
  }
  li em {
    color: ${({ theme }) => theme.text4};
    font-size: 11px;
    font-style: normal;
  }
  li img {
    width: 24px;
    height: 24px;
    border-radius: 50%;
  }
  p {
    color: ${({ theme }) => theme.text4};
    font-size: 13px;
  }
  .quote-metrics {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px 20px;
    margin: 0;
    font-size: 12px;
  }
  .quote-metrics div {
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 4px;
  }
  dt {
    color: ${({ theme }) => theme.text4};
  }
  dd {
    margin: 0;
    font-weight: 500;
  }
  .breakdown {
    max-height: 45%;
    overflow: auto;
  }
`
