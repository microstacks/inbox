# Inbox startup image

This image adds an optimized startup step to the pinned Inbox application image.
The build bakes the two fixed Inbox feature flags into the frontend and records
which files still need runtime configuration. At startup only those files are
rewritten. The deployment's public URL and other browser settings are still read
from the environment. Database migrations still run against the deployed database.

From the repository root, build and publish a versioned tag:

```sh
docker buildx build --platform linux/arm64,linux/amd64 --push \
  --tag microstacks/inbox-zero:TAG startup
```

When the upstream application is rebuilt, update the base digest in
`startup/Dockerfile`. Before updating `.block`, verify the published image index
contains both architectures and test startup with a fresh database.
