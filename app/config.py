from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    database_url: str = "sqlite:///./krikbuzz.db"
    jwt_secret: str = "local-development-only-change-me"
    jwt_expire_minutes: int = 60
    cors_origins: str = "http://localhost:8000,http://127.0.0.1:8000"
    admin_email: str = "admin@krikbuzz.local"
    admin_password: str = "ChangeMe123!"

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()
