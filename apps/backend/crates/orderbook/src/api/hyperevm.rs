//! A live operator check authorizes short-lived admission only on chain 999.
//! The file belongs to the local supervisor. No HTTP header can open the gate.
use {
    axum::{
        extract::{Request, State},
        http::{HeaderValue, Method, StatusCode, header::CACHE_CONTROL},
        middleware::{self, Next},
        response::{IntoResponse, Response},
        routing::MethodRouter,
    },
    std::{
        path::PathBuf,
        sync::Arc,
        time::{Duration, SystemTime},
    },
    tokio::sync::{Mutex, MutexGuard},
};

pub(super) const READY: &str = "/api/hyperevm/ready";
const REVISION: &str = env!("VERGEN_GIT_DESCRIBE");

#[derive(Clone)]
pub(super) struct Admission {
    proof: Option<PathBuf>,
    since: Arc<Mutex<SystemTime>>,
}

impl Admission {
    pub(super) fn load() -> Self {
        Self {
            proof: std::env::var_os("OPHIS_HYPEREVM_ADMISSION_FILE")
                .map(PathBuf::from)
                .filter(|p| p.is_absolute()),
            since: Arc::new(Mutex::new(SystemTime::now())),
        }
    }

    pub(super) fn protect<S: Clone + Send + Sync + 'static>(
        &self,
        route: MethodRouter<S>,
    ) -> MethodRouter<S> {
        route.layer(middleware::from_fn_with_state(self.clone(), admit))
    }

    async fn current(&self) -> Option<MutexGuard<'_, SystemTime>> {
        let path = self.proof.as_ref()?;
        // An order may consume the proof while we read it without the lock.
        let snapshot = *self.since.try_lock().ok()?;
        let meta = tokio::fs::symlink_metadata(path).await.ok()?;
        let issued = meta.modified().ok()?;
        if !meta.is_file()
            || meta.len() != REVISION.len() as u64
            || issued <= snapshot
            || tokio::fs::read(path).await.ok()? != REVISION.as_bytes()
        {
            return None;
        }
        let since = self.since.try_lock().ok()?;
        (*since == snapshot
            && issued
                .elapsed()
                .is_ok_and(|age| age < Duration::from_secs(8)))
        .then_some(since)
    }
}

// A disconnected client can leave an order committed without a response.
struct Submission<'a>(Option<&'a mut SystemTime>);

impl Drop for Submission<'_> {
    fn drop(&mut self) {
        if let Some(since) = self.0.take() {
            *since = SystemTime::now();
        }
    }
}

async fn admit(State(gate): State<Admission>, request: Request, next: Next) -> Response {
    let mut result = StatusCode::SERVICE_UNAVAILABLE.into_response();
    if let Some(mut since) = gate.current().await {
        if request.method() == Method::PUT {
            // The native SDK uploads app data immediately before asking the wallet to send.
            // Recheck after the upload, without holding the order lock during the write.
            drop(since);
            let uploaded = next.run(request).await;
            if gate.current().await.is_some() {
                result = uploaded;
            }
        } else if request.uri().path() == READY {
            drop(since);
            result = next.run(request).await;
        } else {
            let mut submission = Submission(Some(&mut *since));
            result = next.run(request).await;
            if result.status().is_client_error() {
                submission.0 = None;
            }
        }
    }
    result
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    result
}

#[cfg(test)]
mod tests {
    use {
        super::*,
        axum::{
            Router,
            body::Body,
            routing::{delete, post, put},
        },
        std::{fs, time::UNIX_EPOCH},
        tower::ServiceExt as _,
    };

    #[test]
    fn interrupted_submission_requires_a_new_check() {
        let mut since = UNIX_EPOCH;
        drop(Submission(Some(&mut since)));
        assert!(since > UNIX_EPOCH);
    }

    #[tokio::test]
    async fn metadata_needs_live_admission_through_handoff_without_spending_an_order_slot() {
        let tmp = tempfile::tempdir().unwrap();
        let proof = tmp.path().join("proof");
        let gate = Admission {
            proof: Some(proof.clone()),
            since: Arc::new(Mutex::new(UNIX_EPOCH)),
        };
        let stop = proof.clone();
        let app = Router::new()
            .route(
                "/upload",
                gate.protect(put(|| async { StatusCode::CREATED })),
            )
            .route(
                "/interrupted",
                gate.protect(put(move || async move {
                    fs::remove_file(stop).unwrap();
                    StatusCode::OK
                })),
            );
        let upload = async |path: &'static str| {
            let request = Request::put(path).body(Body::empty()).unwrap();
            app.clone().oneshot(request).await.unwrap()
        };
        assert_eq!(upload("/upload").await.status(), 503);
        fs::write(&proof, REVISION).unwrap();
        let (first, second) = tokio::join!(upload("/upload"), upload("/upload"));
        assert_eq!(first.status(), 201);
        assert_eq!(second.status(), 201);
        let reply = upload("/interrupted").await;
        assert_eq!(reply.status(), 503);
        assert_eq!(reply.headers()[CACHE_CONTROL], "no-store");
        assert!(!proof.exists());
    }

    #[tokio::test]
    async fn admission_expires_across_failures_and_restarts_but_cancellation_stays_open() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("proof");
        let gate = Admission {
            proof: Some(file.clone()),
            since: Arc::new(Mutex::new(UNIX_EPOCH)),
        };
        let app = Router::new()
            .route(
                READY,
                gate.protect(post(|| async { StatusCode::NO_CONTENT })),
            )
            .route(
                "/api/v1/orders",
                gate.protect(post(|| async { StatusCode::CREATED })),
            )
            .route("/api/v1/orders", delete(|| async { StatusCode::OK }));
        let call = async |method: &'static str, path: &'static str| {
            let req = Request::builder()
                .method(method)
                .uri(path)
                .header("Authorization", REVISION)
                .body(Body::empty())
                .unwrap();
            app.clone().oneshot(req).await.unwrap()
        };
        assert_eq!(call("POST", READY).await.status(), 503);
        assert_eq!(call("DELETE", "/api/v1/orders").await.status(), 200);
        fs::write(&file, "wrong release").unwrap();
        assert_eq!(call("POST", "/api/v1/orders").await.status(), 503);
        fs::write(&file, REVISION).unwrap();
        let reply = call("POST", READY).await;
        assert_eq!(reply.status(), 204);
        assert_eq!(reply.headers()[CACHE_CONTROL], "no-store");
        let submit = || call("POST", "/api/v1/orders");
        let (first, second) = tokio::join!(submit(), submit());
        let mut statuses = [first.status().as_u16(), second.status().as_u16()];
        statuses.sort();
        assert_eq!(statuses, [201, 503]);
        assert_eq!(call("POST", READY).await.status(), 503);
        assert_eq!(submit().await.status(), 503);
        assert_eq!(call("DELETE", "/api/v1/orders").await.status(), 200);
        tokio::time::sleep(Duration::from_millis(10)).await;
        fs::write(&file, REVISION).unwrap();
        assert_eq!(call("POST", READY).await.status(), 204);
        *gate.since.lock().await = SystemTime::now() + Duration::from_secs(1);
        assert_eq!(call("POST", READY).await.status(), 503);
        *gate.since.lock().await = UNIX_EPOCH;
        fs::File::open(&file)
            .unwrap()
            .set_modified(UNIX_EPOCH + Duration::from_secs(1))
            .unwrap();
        assert_eq!(call("POST", READY).await.status(), 503);
        assert_eq!(call("POST", "/api/v1/orders").await.status(), 503);
    }
}
