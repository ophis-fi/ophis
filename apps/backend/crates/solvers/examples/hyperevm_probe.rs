//! Bounded comparison from the Mini. No signing material, listener or order
//! API.
use {
    alloy::primitives::{B256, U64, U256},
    anyhow::{Context, Result, ensure},
    ethrpc::block_context::{BlockContext, Error as ReadError, ReadOnlyRpc},
    serde::Deserialize,
    serde_json::{Value, json},
    shared::hyperevm::{Group, MULTICALL, USDT0, WRAPPED},
    std::time::{Duration, Instant, SystemTime, UNIX_EPOCH},
    tokio::time::sleep,
};

const OFFICIAL: &str = "https://rpc.hyperliquid.xyz/evm";
const HYPURRSCAN: &str = "https://rpc.hypurrscan.io";
const STAKELY: &str = "https://hyperliquid-json-rpc.stakely.io";

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Header {
    number: U64,
    hash: B256,
    timestamp: U64,
    parent_hash: B256,
    state_root: B256,
    transactions_root: B256,
    receipts_root: B256,
}

fn clock() -> Result<u64> {
    Ok(SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs())
}
#[derive(Debug, thiserror::Error)]
#[error("{0}")]
struct Unavailable(&'static str);

fn block(data: Value) -> Result<Value> {
    ensure!(
        data["jsonrpc"] == "2.0" && data["id"] == 1,
        "invalid response envelope"
    );
    if let Some(error) = data.get("error").filter(|err| !err.is_null()) {
        ensure!(data.get("result").is_none(), "ambiguous block response");
        let code = error["code"].as_i64().context("missing RPC error code")?;
        if matches!(code, -32005 | -32002 | -32603 | 429) {
            return Err(Unavailable("temporary RPC error")).context(format!("code {code}"));
        }
        anyhow::bail!("RPC error code {code}");
    }
    match data.get("result") {
        Some(Value::Null) => Err(Unavailable("block not available").into()),
        Some(block @ Value::Object(_)) => Ok(block.clone()),
        _ => anyhow::bail!("missing or malformed block"),
    }
}

fn transient(err: &anyhow::Error) -> bool {
    err.is::<Unavailable>()
        || err.is::<tokio::time::error::Elapsed>()
        || err
            .chain()
            .filter_map(|cause| cause.downcast_ref::<reqwest::Error>())
            .any(|error| {
                error.is_timeout()
                    || error.is_connect()
                    || error
                        .status()
                        .is_some_and(|s| s.as_u16() == 429 || s.is_server_error())
            })
}

// Drop this observation when a replica lacks the agreed block. Never repin a
// quote or treat a different block, a revert or a data mismatch as downtime.
fn call_error(err: ReadError, hash: B256) -> anyhow::Error {
    if let ReadError::Rpc(rpc) = &err
        && rpc.code == -32001
        && rpc.message == format!("block not found: canonical hash {hash:#x}")
    {
        return anyhow::Error::new(err).context(Unavailable("pinned block unavailable"));
    }
    err.into()
}

async fn header(client: &reqwest::Client, url: &str, height: &str) -> Result<Header> {
    let mut res = client.post(url)
        .json(&json!({"jsonrpc":"2.0","id":1,"method":"eth_getBlockByNumber","params":[height,false]}))
        .send().await?.error_for_status()?;
    let mut body = Vec::new();
    while let Some(chunk) = res.chunk().await? {
        ensure!(body.len() + chunk.len() <= 1_048_576, "oversized header");
        body.extend_from_slice(&chunk);
    }
    let data: Value = serde_json::from_slice(&body)?;
    let header: Header = serde_json::from_value(block(data)?)?;
    ensure!(header.hash != B256::ZERO, "invalid header hash");
    Ok(header)
}

// Only replace an unavailable source. Never break a tie or count Stakely twice.
async fn agree(
    left: Result<Header>,
    right: Result<Header>,
    primary: &str,
    spare: impl Future<Output = Result<Header>>,
) -> Result<(Header, [&'static str; 2])> {
    let (a, b, names) = match (left, right) {
        (Ok(a), Ok(b)) => (
            a,
            b,
            [
                if primary == OFFICIAL {
                    "Hyperliquid"
                } else {
                    "Stakely"
                },
                "HypurrScan",
            ],
        ),
        (Err(e), Ok(b)) if primary == OFFICIAL && transient(&e) => {
            (spare.await?, b, ["Stakely", "HypurrScan"])
        }
        (Ok(a), Err(e)) if primary == OFFICIAL && transient(&e) => {
            (a, spare.await?, ["Hyperliquid", "Stakely"])
        }
        (Err(e), Err(other)) if transient(&e) => return Err(other),
        (Err(e), _) | (_, Err(e)) => return Err(e),
    };
    ensure!(a == b, "header mismatch");
    Ok((a, names))
}

fn requested_quote(token: &str, units: &str) -> Result<(bool, U256)> {
    let reverse = match token {
        "HYPE" => false,
        "USDT0" => true,
        _ => anyhow::bail!("unsupported sell asset"),
    };
    ensure!(
        (1..=78).contains(&units.len())
            && !units.starts_with('0')
            && units.bytes().all(|b| b.is_ascii_digit()),
        "expected positive base units"
    );
    Ok((reverse, U256::from_str_radix(units, 10)?))
}

async fn check(reverse: bool, amount: U256) -> Result<Value> {
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    let (primary, latest) = match header(&http, OFFICIAL, "latest").await {
        Ok(h) => (OFFICIAL, h),
        Err(e) if transient(&e) => (
            STAKELY,
            header(&http, STAKELY, "latest")
                .await
                .context("Stakely latest")?,
        ),
        Err(e) => return Err(e.context("Hyperliquid latest")),
    };
    let n = latest
        .number
        .to::<u64>()
        .checked_sub(3)
        .context("invalid head")?;
    let height = format!("0x{n:x}");
    sleep(Duration::from_millis(1700)).await;
    let pinned = async |url: &'static str| {
        header(&http, url, &height)
            .await
            .with_context(|| format!("{url} {height}"))
    };
    let (a, b) = tokio::join!(pinned(primary), pinned(HYPURRSCAN));
    let (agreed, sources) = agree(a, b, primary, pinned(STAKELY)).await?;
    ensure!(agreed.number == U64::from(n), "wrong header height");
    let hash = agreed.hash;
    let ts = agreed.timestamp.to::<u64>();
    let now = clock()?;
    ensure!(ts <= now && now - ts <= 20, "stale or future header");
    let ctx = BlockContext {
        chain_id: 999,
        hash,
        number: n,
        observed_at_unix_millis: clock()? * 1000,
    };
    let (sell, buy) = if reverse {
        (USDT0, WRAPPED)
    } else {
        (WRAPPED, USDT0)
    };
    let public = ReadOnlyRpc::try_new(
        "https://hyperliquid-rpc.publicnode.com".parse()?,
        999,
        "ophis-quote-check/1.0",
    )?;
    let purroof = ReadOnlyRpc::try_new(
        "https://rpc.purroofgroup.com".parse()?,
        999,
        "ophis-quote-check/1.0",
    )?;
    let mut values = serde_json::Map::new();
    let mut elapsed = Vec::new();
    let mut candidates = Vec::new();
    for group in [Group::First, Group::Second] {
        let data = group.reads(sell, buy, amount);
        let start = Instant::now();
        let (x, y) = tokio::try_join!(
            async {
                public
                    .call_at(ctx, MULTICALL, data.clone())
                    .await
                    .map_err(|e| call_error(e, hash))
                    .context("PublicNode call")
            },
            async {
                purroof
                    .call_at(ctx, MULTICALL, data.clone())
                    .await
                    .map_err(|e| call_error(e, hash))
                    .context("Purroof call")
            }
        )?;
        elapsed.push(start.elapsed().as_millis());
        ensure!(x == y, "RPC result mismatch");
        candidates.push(group.best(&x, amount).context("no eligible venue")?);
        for (venue, output) in group.outputs(&x, amount).context("malformed multicall")? {
            values.insert(
                format!("{venue:?}"),
                json!(output.context("pool unavailable")?.to_string()),
            );
        }
        if matches!(group, Group::First) {
            sleep(Duration::from_millis(1700)).await;
        }
    }
    ensure!(
        values.len() == Group::First.venues().len() + Group::Second.venues().len()
            && clock()?.abs_diff(ts) <= 25,
        "stale or incomplete sample"
    );
    let (venue, best) = candidates
        .into_iter()
        .max_by_key(|(_, out)| *out)
        .context("empty comparison")?;
    ensure!(!best.is_zero(), "zero output");
    Ok(json!({
        "at":clock()?, "timestamp":ts, "height":n, "hash":hash, "header_sources":sources,
        "sell":if reverse{"USDT0"}else{"HYPE"}, "amount":amount.to_string(),
        "amounts":values, "pair_ms":elapsed, "venue":format!("{venue:?}"), "output":best.to_string(),
    }))
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<()> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let (repeat, reverse, requested) = match args.as_slice() {
        [] => (false, false, None),
        [mode] if mode == "--reverse" => (false, true, None),
        [mode] if mode == "--observe" => (true, false, None),
        [mode, sell, amount] if mode == "--quote" => {
            let (reverse, amount) = requested_quote(
                sell.to_str().context("invalid token")?,
                amount.to_str().context("invalid amount")?,
            )?;
            (false, reverse, Some(amount))
        }
        _ => anyhow::bail!(
            "usage: hyperevm-probe [--reverse | --observe | --quote TOKEN BASE_UNITS]"
        ),
    };
    let t0 = Instant::now();
    let mut misses = 0;
    let mut accepted = 0;
    for i in 0..if repeat { 288 } else { 1 } {
        if i > 0 {
            // Fixed delay, never catch up missed samples with bursts after
            // sleep.
            sleep(Duration::from_secs(600)).await;
            if t0.elapsed() >= Duration::from_secs(48 * 3600) {
                break;
            }
        }
        let reverse = reverse || accepted % 2 == 1;
        let amount = requested.unwrap_or_else(|| {
            let unit = if reverse { 100_000_000 } else { 10u64.pow(18) };
            U256::from(if accepted % 4 >= 2 { unit / 10 } else { unit })
        });
        let observation = tokio::time::timeout(Duration::from_secs(25), check(reverse, amount))
            .await
            .map_err(anyhow::Error::from)
            .and_then(|r| r);
        match observation {
            Ok(value) => {
                println!("{value}");
                misses = 0;
                accepted += 1;
            }
            Err(error) if repeat && transient(&error) && misses < 2 => {
                misses += 1;
                eprintln!(
                    "{} missed attempt {} ({} consecutive): {error:#}",
                    clock()?,
                    i + 1,
                    misses
                );
            }
            Err(error) => return Err(error.context(format!("attempt {}", i + 1))),
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn two_distinct_headers_required_even_during_outages() {
        let h = Header {
            number: U64::from(20),
            timestamp: U64::from(100),
            hash: B256::repeat_byte(1),
            parent_hash: B256::repeat_byte(2),
            state_root: B256::repeat_byte(3),
            receipts_root: B256::repeat_byte(4),
            transactions_root: B256::repeat_byte(5),
        };
        let down = || Err(Unavailable("temporary RPC error").into());
        let spare = || std::future::ready(Ok(h.clone()));
        let unused = || async { panic!("unexpected fallback") };
        let ok = || Ok(h.clone());
        assert_eq!(
            agree(ok(), ok(), OFFICIAL, unused()).await.unwrap().1,
            ["Hyperliquid", "HypurrScan"]
        );
        assert_eq!(
            agree(down(), ok(), OFFICIAL, spare()).await.unwrap().1,
            ["Stakely", "HypurrScan"]
        );
        assert_eq!(
            agree(ok(), down(), OFFICIAL, spare()).await.unwrap().1,
            ["Hyperliquid", "Stakely"]
        );
        assert_eq!(
            agree(ok(), ok(), STAKELY, unused()).await.unwrap().1,
            ["Stakely", "HypurrScan"]
        );
        assert!(agree(ok(), down(), STAKELY, unused()).await.is_err());
        assert!(agree(down(), down(), OFFICIAL, unused()).await.is_err());
        let malformed = || Err(anyhow::anyhow!("malformed header"));
        assert!(agree(malformed(), ok(), OFFICIAL, unused()).await.is_err());
        assert!(!transient(
            &agree(down(), malformed(), OFFICIAL, unused())
                .await
                .unwrap_err()
        ));
        let mut other = h.clone();
        other.state_root = B256::ZERO;
        assert!(
            agree(ok(), Ok(other.clone()), OFFICIAL, unused())
                .await
                .is_err()
        );
        assert!(
            agree(ok(), down(), OFFICIAL, std::future::ready(Ok(other)))
                .await
                .is_err()
        );
    }

    #[test]
    fn exact_input_only() {
        assert_eq!(
            requested_quote("HYPE", "1").unwrap(),
            (false, U256::from(1))
        );
        assert_eq!(
            requested_quote("USDT0", "1234567").unwrap(),
            (true, U256::from(1234567))
        );
        for amount in ["0", "", "-1", "01", "1.0", "1e2", "0x03", &"9".repeat(78)] {
            assert!(requested_quote("HYPE", amount).is_err());
        }
        assert!(requested_quote("WHYPE", "1").is_err());
    }

    #[test]
    fn only_a_missing_matching_block_can_skip_a_call() {
        let hash = B256::repeat_byte(1);
        let failure = |code: i64, message: String| {
            let rpc = serde_json::from_value(json!({"code":code,"message":message})).unwrap();
            call_error(ReadError::Rpc(rpc), hash).context("PublicNode call")
        };
        let missing = format!("block not found: canonical hash {hash:#x}");
        assert!(transient(&failure(-32001, missing.clone())));
        assert!(!transient(&failure(-32000, missing)));
        assert!(!transient(&failure(-32001, "execution reverted".into())));
        assert!(!transient(&failure(
            -32001,
            format!("block not found: canonical hash {:#x}", B256::ZERO),
        )));
    }

    #[test]
    fn only_availability_errors_can_skip_an_observation() {
        for reply in [json!({"result":null}), json!({"error":{"code":-32005}})] {
            let mut data = reply;
            data["jsonrpc"] = json!("2.0");
            data["id"] = json!(1);
            assert!(transient(&block(data).unwrap_err().context("HypurrScan")));
        }
        for data in [
            json!({"jsonrpc":"2.0","id":2,"result":null}),
            json!({"jsonrpc":"2.0","id":1}),
            json!({"jsonrpc":"2.0","id":1,"result":"untrusted"}),
            json!({"jsonrpc":"2.0","id":1,"result":{},"error":{"code":429}}),
            json!({"jsonrpc":"2.0","id":1,"error":{"code":-32602}}),
        ] {
            assert!(!transient(&block(data).unwrap_err()));
        }
        assert!(!transient(&anyhow::anyhow!("RPC result mismatch")));
        let h = json!({"number":"0x1"});
        assert_eq!(
            block(json!({"jsonrpc":"2.0","id":1,"result":h})).unwrap(),
            h
        );
    }
}
