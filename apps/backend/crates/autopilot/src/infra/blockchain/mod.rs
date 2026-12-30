use {
    self::contracts::Contracts,
    crate::{boundary, domain},
    alloy::{
        consensus::Transaction as _,
        eips::Encodable2718,
        primitives::keccak256,
        providers::{Provider, ext::DebugApi},
        rpc::types::{
            Transaction,
            TransactionReceipt,
            trace::geth::{GethDebugBuiltInTracerType, GethDebugTracingOptions, GethTrace},
        },
    },
    anyhow::ensure,
    chain::Chain,
    eth_domain_types as eth,
    ethrpc::{Web3, block_stream::CurrentBlockWatcher},
    thiserror::Error,
    url::Url,
};

pub mod contracts;

/// An Ethereum RPC connection.
pub struct Rpc {
    web3: Web3,
    chain: Chain,
    url: Url,
}

impl Rpc {
    /// Instantiate an RPC client to an Ethereum (or Ethereum-compatible) node
    /// at the specifed URL.
    pub async fn new(url: &url::Url, ethrpc_args: &shared::web3::Arguments) -> Result<Self, Error> {
        let web3 = boundary::web3_client(url, ethrpc_args);
        let chain = Chain::try_from(web3.provider.get_chain_id().await?)
            .map_err(|_| Error::UnsupportedChain)?;

        Ok(Self {
            web3,
            chain,
            url: url.clone(),
        })
    }

    /// Returns the chain for the RPC connection.
    pub fn chain(&self) -> Chain {
        self.chain
    }

    /// Returns a reference to the underlying web3 client.
    pub fn web3(&self) -> &Web3 {
        &self.web3
    }

    /// Returns a reference to the underlying RPC URL.
    pub fn url(&self) -> &Url {
        &self.url
    }
}

/// The Ethereum blockchain.
#[derive(Clone)]
pub struct Ethereum {
    web3: Web3,
    unbuffered_web3: Web3,
    chain: Chain,
    current_block: CurrentBlockWatcher,
    contracts: Contracts,
}

impl Ethereum {
    /// Access the Ethereum blockchain through an RPC API.
    ///
    /// # Panics
    ///
    /// Since this type is essential for the program this method will panic on
    /// any initialization error.
    pub async fn new(
        web3: Web3,
        unbuffered_web3: Web3,
        chain: &Chain,
        url: Url,
        addresses: contracts::Addresses,
        current_block_args: &shared::current_block::Arguments,
    ) -> Self {
        let contracts = Contracts::new(&web3, chain, addresses).await;

        Self {
            current_block: current_block_args
                .stream(url, unbuffered_web3.provider.clone())
                .await
                .expect("couldn't initialize current block stream"),
            web3,
            unbuffered_web3,
            chain: *chain,
            contracts,
        }
    }

    pub fn chain(&self) -> &Chain {
        &self.chain
    }

    /// Returns a stream that monitors the block chain to inform about the
    /// current and new blocks.
    pub fn current_block(&self) -> &CurrentBlockWatcher {
        &self.current_block
    }

    pub fn contracts(&self) -> &Contracts {
        &self.contracts
    }

    pub async fn transaction(
        &self,
        hash: eth::TxId,
    ) -> Result<domain::blockchain::Transaction, Error> {
        let receipt = self.web3.provider.get_transaction_receipt(hash.0);
        // A direct settle call is the root frame. Only wrapped calls need a
        // full trace on HyperEVM, where most public RPCs lack the debug API.
        let (receipt, calls) = if self.chain == Chain::HyperEvmMainnet {
            let (receipt, tx) =
                tokio::try_join!(receipt, self.web3.provider.get_transaction_by_hash(hash.0))?;
            let receipt = receipt.ok_or(Error::TransactionNotFound)?;
            let tx = tx.ok_or(Error::TransactionNotFound)?;
            let direct =
                direct_settlement(hash, &receipt, tx, *self.contracts.settlement().address())
                    .map_err(Error::IncompleteTransactionData)?;
            let calls = match direct {
                Some(frame) => frame,
                None => self.trace(hash).await?,
            };
            (receipt, calls)
        } else {
            let (receipt, calls) = tokio::try_join!(
                async { receipt.await.map_err(Error::from) },
                self.trace(hash)
            )?;
            (receipt.ok_or(Error::TransactionNotFound)?, calls)
        };
        let block_hash =
            receipt
                .block_hash
                .ok_or(Error::IncompleteTransactionData(anyhow::anyhow!(
                    "missing block_hash"
                )))?;
        let block = self
            .web3
            .provider
            .get_block_by_hash(block_hash)
            .await?
            .ok_or(Error::TransactionNotFound)?;

        if self.chain == Chain::HyperEvmMainnet
            && (block.header.hash != block_hash
                || Some(block.header.number) != receipt.block_number
                || receipt
                    .transaction_index
                    .and_then(|i| block.transactions.hashes().nth(i as usize))
                    != Some(hash.0))
        {
            return Err(Error::IncompleteTransactionData(anyhow::anyhow!(
                "settlement does not match block"
            )));
        }
        into_domain(receipt, calls, block.header.timestamp)
            .map_err(Error::IncompleteTransactionData)
    }

    async fn trace(&self, hash: eth::TxId) -> Result<domain::blockchain::CallFrame, Error> {
        // Some providers reject batched debug calls.
        let trace = self
            .unbuffered_web3
            .provider
            .debug_trace_transaction(
                hash.0,
                GethDebugTracingOptions::new_tracer(GethDebugBuiltInTracerType::CallTracer),
            )
            .await?;
        match trace {
            GethTrace::CallTracer(frame) => Ok(frame.into()),
            other => Err(Error::IncompleteTransactionData(anyhow::anyhow!(
                "unsupported trace call {other:?}"
            ))),
        }
    }
}

fn direct_settlement(
    hash: eth::TxId,
    receipt: &TransactionReceipt,
    tx: Transaction,
    settlement: eth::Address,
) -> anyhow::Result<Option<domain::blockchain::CallFrame>> {
    ensure!(
        receipt.status()
            && receipt.transaction_hash == hash.0
            && tx.block_hash.is_some()
            && tx.block_hash == receipt.block_hash
            && tx.block_number.is_some()
            && tx.block_number == receipt.block_number
            && tx.transaction_index.is_some()
            && tx.transaction_index == receipt.transaction_index
            && tx.inner.signer() == receipt.from
            && tx.to() == receipt.to,
        "settlement transaction and receipt disagree"
    );
    let frame = domain::blockchain::CallFrame {
        from: receipt.from,
        to: receipt.to,
        input: tx.input().clone(),
        calls: vec![],
    };
    if !domain::settlement::transaction::is_settlement_trace(&frame, settlement) {
        return Ok(None);
    }
    let signed = tx.into_inner();
    ensure!(
        signed.chain_id() == Some(Chain::HyperEvmMainnet.id())
            && *signed.tx_hash() == hash.0
            && keccak256(signed.encoded_2718()) == hash.0
            && signed
                .signature()
                .recover_address_from_prehash(&signed.signature_hash())?
                == receipt.from,
        "invalid direct settlement transaction"
    );
    Ok(Some(frame))
}

fn into_domain(
    receipt: TransactionReceipt,
    trace_calls: domain::blockchain::CallFrame,
    timestamp: u64,
) -> anyhow::Result<domain::blockchain::Transaction> {
    Ok(domain::blockchain::Transaction {
        hash: receipt.transaction_hash.into(),
        from: receipt.from,
        block: receipt
            .block_number
            .ok_or(anyhow::anyhow!("missing block_number"))?
            .into(),
        gas: receipt.gas_used.into(),
        gas_price: receipt.effective_gas_price.into(),
        timestamp: u32::try_from(timestamp)?,
        trace_calls,
    })
}

#[derive(Debug, Error)]
pub enum Error {
    #[error("alloy transport error: {0:?}")]
    Alloy(#[from] alloy::transports::TransportError),
    #[error("missing field {0}, node client bug?")]
    IncompleteTransactionData(anyhow::Error),
    #[error("transaction not found")]
    TransactionNotFound,
    #[error("unsupported chain")]
    UnsupportedChain,
}

#[cfg(test)]
mod tests {
    use {
        super::*,
        alloy::{
            consensus::{SignableTransaction, TxEip1559, TxEnvelope, transaction::Recovered},
            primitives::{Address, B256, Bloom, Signature, hex},
        },
        serde_json::json,
    };

    #[test]
    fn hyperevm_direct_settlement_requires_matching_signed_input_and_receipt() {
        let settlement = Address::repeat_byte(1);
        let signed: TxEnvelope = TxEip1559 {
            chain_id: 999,
            to: settlement.into(),
            input: hex!("13d79a0b0000000000000001").into(),
            ..Default::default()
        }
        .into_signed(Signature::test_signature())
        .into();
        let hash = eth::TxId(*signed.tx_hash());
        let signer = signed
            .signature()
            .recover_address_from_prehash(&signed.signature_hash())
            .unwrap();
        let mut tx = Transaction {
            inner: Recovered::new_unchecked(signed, signer),
            block_hash: Some(B256::repeat_byte(2)),
            block_number: Some(3),
            transaction_index: Some(0),
            effective_gas_price: None,
        };
        let mut receipt: TransactionReceipt = serde_json::from_value(json!({
            "transactionHash": hash.0, "blockHash": tx.block_hash,
            "blockNumber": "0x3", "transactionIndex": "0x0",
            "from": tx.inner.signer(), "to": settlement, "status": "0x1",
            "gasUsed": "0x1", "effectiveGasPrice": "0x1", "cumulativeGasUsed": "0x1",
            "logs": [], "logsBloom": Bloom::ZERO, "type": "0x2"
        }))
        .unwrap();
        let frame = direct_settlement(hash, &receipt, tx.clone(), settlement)
            .unwrap()
            .unwrap();
        assert_eq!(frame.input, *tx.input());
        assert_eq!(frame.from, receipt.from);
        assert!(
            direct_settlement(hash, &receipt, tx.clone(), Address::ZERO)
                .unwrap()
                .is_none()
        );
        tx.block_number = Some(4);
        assert!(direct_settlement(hash, &receipt, tx.clone(), settlement).is_err());
        tx.block_number = receipt.block_number;
        receipt.transaction_hash = B256::ZERO;
        assert!(direct_settlement(eth::TxId(B256::ZERO), &receipt, tx, settlement).is_err());
    }
}
