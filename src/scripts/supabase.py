import psycopg2
from dotenv import load_dotenv
import os
import subprocess
import sys
from urllib.parse import urlparse

script_dir = os.path.dirname(os.path.abspath(__file__))
project_root = os.path.join(script_dir, "..", "..")
env_path = os.path.join(project_root, ".env")

if os.path.exists(env_path):
    load_dotenv(env_path)
else:
    load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL")

if not DATABASE_URL:
    print("Error: DATABASE_URL not found in .env file")
    sys.exit(1)

try:
    parsed = urlparse(DATABASE_URL)
    user = parsed.username
    password = parsed.password
    host = parsed.hostname
    port = parsed.port or 5432
    dbname = parsed.path.lstrip('/')

    print(f"Connecting to database: {host}:{port}/{dbname}")
    
    connection = psycopg2.connect(
        user=user,
        password=password,
        host=host,
        port=port,
        dbname=dbname
    )
    print("✓ Database connection successful!")
    
    cursor = connection.cursor()
    cursor.execute("SELECT NOW();")
    result = cursor.fetchone()
    print(f"✓ Current database time: {result[0]}")
    
    cursor.close()
    connection.close()
    print("✓ Connection closed.")
    
    print("\nApplying Prisma migrations...")
    
    result = subprocess.run(
        ["npx", "prisma", "migrate", "deploy"],
        cwd=project_root,
        env={**os.environ, "DATABASE_URL": DATABASE_URL},
        capture_output=True,
        text=True
    )
    
    if result.returncode == 0:
        print("✓ Migrations applied successfully!")
        if result.stdout:
            print(result.stdout)
    else:
        print("✗ Migration failed!")
        print(result.stderr)
        sys.exit(1)

except psycopg2.Error as e:
    print(f"✗ Database connection failed: {e}")
    sys.exit(1)
except Exception as e:
    print(f"✗ Error: {e}")
    sys.exit(1)