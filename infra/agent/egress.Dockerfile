# tallyroll's egress proxy for the agent runtime: an allow-listing forward proxy (egress-proxy.mjs,
# from baseworks' agent-runtime testkit). ALLOW names the hosts; everything else is answered 403.
# On Flect the runtime finds it through `calls` and the bridge's AGENT_EGRESS_PROXY.
#   docker build --platform linux/amd64 -f infra/agent/egress.Dockerfile -t ghcr.io/dotlabshq/tallyroll-agent-egress:<tag> infra/agent
FROM node:22-alpine
WORKDIR /proxy
COPY egress-proxy.mjs ./
ENV ALLOW=api.anthropic.com,platform.claude.com,chatgpt.com,auth.openai.com,api.openai.com \
    LOG_FILE=/tmp/egress-decisions.jsonl
USER node
EXPOSE 3128
CMD ["node", "egress-proxy.mjs"]
