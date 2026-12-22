//! Gate the matched route before request body extraction, including implicit
//! HEAD requests.
use {
    axum::{
        extract::{Request, State},
        http::{StatusCode, header::AUTHORIZATION},
        middleware::{self, Next},
        response::{IntoResponse, Response},
        routing::MethodRouter,
    },
    configs::orderbook::api::ApiConfig,
    std::{path::Path, sync::Arc},
    subtle::ConstantTimeEq,
};

#[derive(Default)]
pub(super) struct Credentials {
    operator: Option<Arc<str>>,
    feed: Option<Arc<str>>,
}

fn read(path: Option<&Path>) -> Option<Arc<str>> {
    let path = path?;
    if let Ok(value) = std::fs::read_to_string(path) {
        let token = value.trim_end_matches(['\r', '\n']);
        if token.len() >= 32 && token.bytes().all(|b| b.is_ascii_graphic() && b != b',') {
            return Some(format!("Bearer {token}").into());
        }
    }
    tracing::error!("unreadable or invalid restricted API credential, leaving routes closed");
    None
}

impl Credentials {
    pub(super) fn load(config: &ApiConfig) -> Self {
        let operator = read(config.operator_token_file.as_deref());
        let feed = read(config.partner_fee_feed_token_file.as_deref());
        if operator.is_some() && operator == feed {
            tracing::error!("operator and fee feed credentials must differ, leaving routes closed");
            return Self::default();
        }
        Self { operator, feed }
    }

    pub(super) fn protect<S: Clone + Send + Sync + 'static>(
        &self,
        path: &str,
        route: MethodRouter<S>,
    ) -> Option<MethodRouter<S>> {
        let credential = match path {
            "/restricted/api/v1/partner_fees" => self.feed.clone()?,
            _ if path.starts_with("/restricted/") => self.operator.clone()?,
            _ => return Some(route),
        };
        Some(route.layer(middleware::from_fn_with_state(credential, authorize)))
    }
}

/// Trusted marker for the origin log. An incoming header cannot set it.
#[derive(Clone, Copy)]
pub(super) struct Authorized;

async fn authorize(State(expected): State<Arc<str>>, mut request: Request, next: Next) -> Response {
    let mut values = request.headers().get_all(AUTHORIZATION).iter();
    if let (Some(value), None) = (values.next(), values.next())
        && bool::from(value.as_bytes().ct_eq(expected.as_bytes()))
    {
        request.headers_mut().remove(AUTHORIZATION);
        let mut response = next.run(request).await;
        response.extensions_mut().insert(Authorized);
        return response;
    }
    StatusCode::NOT_FOUND.into_response()
}

#[cfg(test)]
mod tests {
    use {
        super::*,
        axum::{body::Body, routing::get},
        tower::ServiceExt as _,
    };

    const FEED: &str = "/restricted/api/v1/partner_fees";
    const DEBUG: &str = "/restricted/api/v1/debug/simulation";

    #[test]
    fn missing_invalid_or_shared_tokens_keep_routes_closed() {
        let file = tempfile::NamedTempFile::new().unwrap();
        let path = file.path();
        for token in ["", "short", "two words and more than thirty-two characters"] {
            std::fs::write(path, token).unwrap();
            assert!(read(Some(path)).is_none());
        }
        std::fs::write(path, "x".repeat(32)).unwrap();
        let auth = Credentials::load(&ApiConfig {
            operator_token_file: Some(path.to_owned()),
            partner_fee_feed_token_file: Some(path.to_owned()),
            ..Default::default()
        });
        assert!(auth.operator.is_none() && auth.feed.is_none());
        let missing = path.to_owned();
        drop(file);
        assert!(read(Some(&missing)).is_none());
    }

    #[tokio::test]
    async fn closed_by_default_and_credentials_are_scoped() {
        let route = get(|req: Request| async move {
            assert!(!req.headers().contains_key(AUTHORIZATION));
            StatusCode::OK
        });
        let closed = Credentials::default();
        assert!(closed.protect(FEED, route.clone()).is_none());
        assert!(closed.protect(DEBUG, route.clone()).is_none());
        assert!(closed.protect("/api/v1/quote", route.clone()).is_some());

        let auth = Credentials {
            operator: Some("Bearer operator".into()),
            feed: Some("Bearer feed".into()),
        };
        for (path, values, allowed) in [
            (FEED, vec![], false),
            (FEED, vec!["Bearer operator"], false),
            (DEBUG, vec!["Bearer feed"], false),
            (DEBUG, vec!["Bearer operator", "Bearer operator"], false),
            (DEBUG, vec!["Bearer operator"], true),
            (FEED, vec!["Bearer feed"], true),
        ] {
            let mut req = axum::http::Request::builder().uri(path);
            for value in values {
                req = req.header(AUTHORIZATION, value);
            }
            let response = auth
                .protect(path, route.clone())
                .unwrap()
                .oneshot(req.body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(response.extensions().get::<Authorized>().is_some(), allowed);
            assert_eq!(
                response.status(),
                if allowed {
                    StatusCode::OK
                } else {
                    StatusCode::NOT_FOUND
                }
            );
        }
    }
}
