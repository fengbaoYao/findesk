"""Review public source suggestions from the deployed API container."""

import argparse
import asyncio
import json
from uuid import UUID

from fastapi import HTTPException

from api.notebook.public_routes import review_suggestion
from api.notebook.public_store import PublicNotebookStore
from api.notebook.routes import configured_provider
from api.notebook.service import NotebookResearch
from deploy.public_notebook.app import database


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    actions.add_parser("list")
    for action in ("approve", "reject"):
        actions.add_parser(action).add_argument("id", type=UUID)
    args = parser.parse_args()

    store = PublicNotebookStore(database)
    try:
        if args.action == "list":
            result = store.pending_suggestions()
        else:
            research = NotebookResearch(fallback_on_provider_error=True)
            result = asyncio.run(review_suggestion(store, research, configured_provider, str(args.id), args.action))
    except HTTPException as exc:
        parser.exit(1, f"{exc.status_code} {exc.detail}\n")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
