"""Import public HTTPS documents from inside the deployed API container."""

import argparse
import asyncio
import json
import os

from api.notebook.provider import DeepSeekProvider
from api.notebook.public_store import PublicNotebookStore
from api.notebook.schemas import NotebookSourceItem
from api.notebook.service import NotebookResearch
from deploy.public_notebook.app import database


class SeedReader:
    """Allow the bounded public HTTPS reader to handle unavailable upstream Fetch."""

    def __init__(self):
        key = os.getenv("NOTEBOOK_DEEPSEEK_API_KEY", "").strip()
        self.provider = DeepSeekProvider(key) if key else None

    async def fetch(self, url):
        from api.notebook.provider import ProviderError

        if self.provider:
            try:
                return await self.provider.fetch(url)
            except ProviderError:
                pass
        return {}


async def seed(urls):
    store = PublicNotebookStore(database)
    book = store.detail()["notebook"]
    sources = await NotebookResearch().import_sources(
        store, SeedReader, book["id"], [NotebookSourceItem(url=url) for url in urls], book,
    )
    for source in sources:
        print(json.dumps({key: source.get(key) for key in ("id", "title", "url", "status", "gaps")}, ensure_ascii=False))
    return all(source["status"] in {"ready", "partial"} for source in sources)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("urls", metavar="URL", nargs="+")
    raise SystemExit(0 if asyncio.run(seed(parser.parse_args().urls)) else 1)
