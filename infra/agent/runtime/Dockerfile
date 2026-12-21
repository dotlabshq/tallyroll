# tallyroll's agent runtime: baseworks' agent-runtime with the tools a bookkeeping agent needs for
# the files people give it. The base stays as built in baseworks (engine, bridge, Claude, Codex,
# user `agent`, no inbound port); this layer only adds Debian packages, so it moves with the base.
#
#   bank statements   .xlsx (openpyxl), old .xls exports of Turkish banks (xlrd), .csv (stdlib)
#   invoices          PDF to text (poppler's pdftotext, pdfminer), e-Fatura / e-Arşiv UBL-TR XML (lxml)
#   everyday          python3, jq, sqlite3, unzip, file, less
#
# No network tools: the runtime reaches only agent-service and the egress proxy's model hosts.
# The bookkeeper role (infra/agent/crux/agents/bookkeeper/AGENT.md) tells the agent what is here.
#
# The role and the skill (infra/agent/crux) are baked in at /crux-bundle, so a platform with no host
# mounts (Flect) needs nothing beside the image; locally the compose may still mount the folder.
#
#   docker build --platform linux/amd64 -f infra/agent/runtime/Dockerfile -t tallyroll-agent-runtime:<tag> infra/agent
ARG BASE=agent-runtime:0.1.0
FROM ${BASE}
USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      python3 python3-openpyxl python3-xlrd python3-lxml python3-pdfminer \
      poppler-utils jq sqlite3 unzip file less \
 && rm -rf /var/lib/apt/lists/* /usr/share/doc/* /usr/share/man/* \
 && python3 -c "import openpyxl, xlrd, lxml, pdfminer, csv, json, sqlite3; print('python tools ok')"
COPY --chown=agent:agent crux /crux-bundle
ENV CRUX_BUNDLE_DIR=/crux-bundle
USER agent
WORKDIR /home/agent
