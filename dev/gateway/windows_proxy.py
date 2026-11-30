"""Run the pinned LiteLLM proxy with Prisma Client Python on Windows."""

import argparse
import subprocess
import sys
from pathlib import Path

def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--detach", action="store_true")
    args = parser.parse_args()

    if args.detach:
        interpreter = Path(sys.base_prefix) / "python.exe"
        with open("gateway.stdout.log", "wb") as stdout, open("gateway.stderr.log", "wb") as stderr:
            process = subprocess.Popen(
                [str(interpreter), str(Path(__file__).resolve()), "--port", str(args.port)],
                stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr,
                creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP,
            )
        print(process.pid)
        return

    import uvicorn
    from litellm.proxy.db.prisma_client import PrismaWrapper
    from prisma import Prisma

    # Prisma Client Python 0.15 stores the engine through the _engine setter.
    # LiteLLM 1.108.18's drain tracker still assigns the removed private slot.
    engine = getattr(Prisma, "_engine", None)
    if sys.platform == "win32" and isinstance(engine, property) and engine.fset is not None:
        PrismaWrapper._write_engine = staticmethod(engine.fset)

    uvicorn.run("litellm.proxy.proxy_server:app", host="127.0.0.1", port=args.port, access_log=False)


if __name__ == "__main__":
    main()
