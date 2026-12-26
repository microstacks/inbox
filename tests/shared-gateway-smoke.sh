#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

gateway=$(sed 's@https://inbox.microstacks.local {@:28880 {@; /^[[:space:]]*tls /d; s/127\.0\.0\.1:80/127.0.0.1:28881/g' startup/shared-auth.Caddyfile)
mock='
:28881 {
	route {
		handle /api/stack/shared/check {
			route {
				@ready header_regexp Cookie gateway=valid.*inbox=valid
				respond @ready 204
				@needsInbox header_regexp Cookie gateway=valid
				redir @needsInbox /api/auth/workos/gateway 303
				redir * /login 303
			}
		}
		@login_callback {
			path /api/stack/shared/login
			query state=*
		}
		respond @login_callback "SHARED_LOGIN{http.request.uri.query}"
		respond /api/stack/shared/login-start STACK_SIGN_IN_FORM
		respond /login INBOX_LOGIN
		redir /api/stack/shared/logout / 303
		redir /api/stack/shared/google /api/google/linking/auth-url?via=stack 303
		redir /api/stack/shared/microsoft /api/outlook/linking/authorize?launch={http.request.uri.query.launch} 303
		respond /api/google/broker/authorize "GMAIL_COMPLETION:{http.request.uri.query}"
		respond /api/outlook/linking/callback "OUTLOOK_COMPLETION:{http.request.uri.query}"
		respond /api/auth/workos/gateway SESSION_BRIDGE
		respond /images/new-landing/video-thumbnail.webp PUBLIC_IMAGE
		respond /_next/image PRIVATE_IMAGE_OPTIMIZER
		respond /connect-mailbox INBOX
		respond 404
	}
}'
cid=$(docker create --entrypoint /bin/sh -e "CONFIG=$gateway
$mock" caddy:2 -ec '
	printf "%s\n" "$CONFIG" >/tmp/SharedGateway.Caddyfile
	caddy run --config /tmp/SharedGateway.Caddyfile --adapter caddyfile >/tmp/caddy.log 2>&1 &
	pid=$!
	trap "kill $pid 2>/dev/null || true" EXIT
	for i in 1 2 3 4 5; do
		if nc -z -w 1 127.0.0.1 28880; then break; fi
		sleep 1
	done
	check() {
		response=$({
			printf "%s %s HTTP/1.1\r\nHost: inbox.microstacks.local\r\nCookie: %s\r\nConnection: close\r\n\r\n" "$1" "$2" "$3"
			sleep 0.2
		} | nc -w 4 127.0.0.1 28880 | tr -d "\r")
		printf "%s %s: " "$1" "$2"
		printf "%s\n" "$response" | grep -m 1 -Fx "$4" ||
			{ printf "%s\n" "$response"; cat /tmp/caddy.log; exit 1; }
	}
	check GET / "" "Location: /login"
	check GET /login "" INBOX_LOGIN
	check GET "/login?retry=1" "" INBOX_LOGIN
	check GET /images/new-landing/video-thumbnail.webp "" PUBLIC_IMAGE
	check POST /images/new-landing/video-thumbnail.webp "" "Location: /login"
	check GET "/_next/image?url=/images/new-landing/video-thumbnail.webp&w=640&q=75" "" "Location: /login"
	check GET /_stack/auth/start "" STACK_SIGN_IN_FORM
	check POST /_stack/auth/start "" "Location: /login"
	check GET "/login?ticket=fixture&state=fixture" "" "SHARED_LOGINticket=fixture&state=fixture"
	check GET "/login?error=denied&state=fixture" "" "SHARED_LOGINerror=denied&state=fixture"
	check GET /api/stack/shared/login "" "Location: /login"
	check GET / gateway=valid "Location: /api/auth/workos/gateway"
	check GET /api/auth/workos/gateway gateway=valid SESSION_BRIDGE
	check GET / "gateway=valid; inbox=valid" INBOX
	check GET /google "" "Location: /login"
	check GET /google "gateway=valid; inbox=valid" "Location: /api/google/linking/auth-url?via=stack"
	check POST /google/token "gateway=valid; inbox=valid" "HTTP/1.1 404 Not Found"
	check GET /microsoft "" "Location: /login"
	check GET "/microsoft?launch=fixture" "gateway=valid; inbox=valid" "Location: /api/outlook/linking/authorize?launch=fixture"
	check POST /microsoft/token "gateway=valid; inbox=valid" "HTTP/1.1 404 Not Found"
	check GET /microsoft/attempts/fixture "gateway=valid; inbox=valid" "HTTP/1.1 404 Not Found"
	check GET "/google/complete?attempt=fixture" "gateway=valid; inbox=valid" "GMAIL_COMPLETION:resume=fixture"
	check GET "/microsoft/complete?attempt=fixture" "gateway=valid; inbox=valid" "OUTLOOK_COMPLETION:microsoft_attempt=fixture"
	check GET "/microsoft/complete?attempt=fixture" "" "Location: /login"
	check GET /session "gateway=valid; inbox=valid" "HTTP/1.1 404 Not Found"
	check POST /logout gateway=valid "Location: /"
	check GET /logout "" "Location: /"
')
trap 'docker rm -f "$cid" >/dev/null' EXIT
docker start "$cid" >/dev/null
rc=$(docker wait "$cid")
docker logs "$cid"
test "$rc" = 0
