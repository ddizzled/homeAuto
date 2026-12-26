Import("env")

from pathlib import Path
import os
import subprocess


project_dir = Path(env.subst("$PROJECT_DIR"))
firmware_dir = project_dir.parent
repo_dir = firmware_dir.parent
config_path = Path(os.environ.get("CONFIG_PATH", repo_dir / "config.yaml"))
if not config_path.is_absolute():
    config_path = repo_dir / config_path

args = [
    "node",
    str(firmware_dir / "scripts" / "generate_config.js"),
    str(config_path),
    str(project_dir / "include" / "dashboard_config.h"),
]
if project_dir.name == "weatherSensing":
    args.append("--weather")

subprocess.run(args, cwd=repo_dir, check=True)
