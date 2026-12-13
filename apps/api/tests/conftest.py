from collections.abc import AsyncGenerator, Generator
from datetime import date, datetime, timezone
from uuid import UUID

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, create_engine

from app.core.config import settings
from app.core.deps import get_session
from app.core.limiter import limiter
from app.core.security import create_access_token, hash_password
from app.main import app
from app.models import City, Location, Plan, PlanPrice, PlanType, User
from app.models.event_category_catalog import EventCategoryCatalog
from app.models.gastro_type_catalog import GastroTypeCatalog
from app.models.plan import PricingType
from app.models.subscription import Subscription, SubscriptionStatus

# Etapa 12a — mismos 13 keys/10 keys que antes vivían hardcodeados en
# VALID_CATEGORIES (schemas/event.py) y GASTRO_TYPES
# (models/location_gastro_type.py), ahora en las tablas catálogo. Los tests
# que crean eventos/lugares gastronómicos con estas categorías/tipos
# dependen de que existan y estén activos — mismo dato que inserta la
# migración de la Etapa 12a en la DB real.
_SEED_CATEGORIES = [
    "musica", "fiesta", "teatro", "feria", "dj", "milonga", "pena",
    "standup", "arte", "recital", "cine", "infantil", "deportes",
]
_SEED_GASTRO_TYPES = [
    "cerveceria", "restaurante", "parrilla", "bar", "cafe", "pizzeria",
    "heladeria", "rotiseria", "vinoteca", "otro",
]
# Etapa "Gastronomía y otros" — grupo "espacios" (migración
# 0029_add_grupo_to_gastro_types.py), mismo patrón que _SEED_GASTRO_TYPES.
_SEED_ESPACIOS_TYPES = ["club", "centro", "salon"]


@pytest.fixture(autouse=True)
def _reset_rate_limiter() -> None:
    # Etapa 9c — login/register/webhook ahora tienen rate limiting (slowapi).
    # Sin este reset, tests que llaman esos endpoints varias veces en la
    # misma corrida comparten la misma IP de test (ASGITransport) y el
    # contador de slowapi persiste entre tests, haciendo que tests
    # posteriores fallen con 429 sin relación con lo que están probando.
    limiter.reset()


@pytest.fixture(autouse=True)
def _disable_resend(monkeypatch: pytest.MonkeyPatch) -> None:
    # Si el `.env` local tiene un RESEND_API_KEY real, los tests mandarían
    # emails de verdad (y los que esperan "Resend no configurado", como el
    # `reset_token` de debug de forgot-password, fallarían). Los tests que
    # prueban el envío setean la key a mano y mockean resend.Emails.send.
    monkeypatch.setattr(settings, "resend_api_key", None)


@pytest.fixture(name="session")
def session_fixture() -> Generator[Session, None, None]:
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        for i, key in enumerate(_SEED_CATEGORIES):
            session.add(EventCategoryCatalog(key=key, name=key, sort_order=i))
        for i, key in enumerate(_SEED_GASTRO_TYPES):
            session.add(GastroTypeCatalog(key=key, name=key, sort_order=i))
        for i, key in enumerate(_SEED_ESPACIOS_TYPES):
            session.add(GastroTypeCatalog(key=key, name=key, sort_order=len(_SEED_GASTRO_TYPES) + i, grupo="espacios"))
        session.commit()
        yield session


@pytest.fixture(name="client")
async def client_fixture(session: Session) -> AsyncGenerator[AsyncClient, None]:
    def get_session_override() -> Generator[Session, None, None]:
        yield session

    app.dependency_overrides[get_session] = get_session_override

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        yield client

    app.dependency_overrides.clear()


@pytest.fixture(name="city")
def city_fixture(session: Session) -> City:
    city = City(name="General Roca", province="Río Negro", is_active=True)
    session.add(city)
    session.commit()
    session.refresh(city)
    return city


@pytest.fixture(name="organizer")
def organizer_fixture(session: Session, city: City) -> User:
    user = User(
        email="organizador@sesale.com.ar",
        hashed_password=hash_password("Password123!"),
        full_name="Juan Pérez",
        public_name="El Tinglado Bar",
        city_id=city.id,
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


@pytest.fixture(name="admin")
def admin_fixture(session: Session, city: City) -> User:
    user = User(
        email="admin@sesale.com.ar",
        hashed_password=hash_password("AdminPass123!"),
        role="admin",
        full_name="Admin seSALE",
        public_name="Admin seSALE",
        city_id=city.id,
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


@pytest.fixture(name="user_token_headers")
def user_token_headers_fixture(organizer: User) -> dict[str, str]:
    token = create_access_token(organizer.id, organizer.role)
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(name="admin_token_headers")
def admin_token_headers_fixture(admin: User) -> dict[str, str]:
    token = create_access_token(admin.id, admin.role)
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(name="location")
def location_fixture(session: Session, city: City) -> Location:
    location = Location(name="El Tinglado Bar", address="Av. Roca 1240", city_id=city.id)
    session.add(location)
    session.commit()
    session.refresh(location)
    return location


@pytest.fixture(name="plan_gratis")
def plan_gratis_fixture(session: Session, admin: User) -> Plan:
    plan = Plan(name="Gratuito", plan_type=PlanType.gratis, pricing_type=PricingType.fixed, is_active=True)
    session.add(plan)
    session.commit()
    session.refresh(plan)
    session.add(PlanPrice(plan_id=plan.id, amount=0, valid_from=date.today(), created_by=admin.id))
    session.commit()
    return plan


@pytest.fixture(name="plan_banner")
def plan_banner_fixture(session: Session) -> Plan:
    plan = Plan(name="Banner web", plan_type=PlanType.banner, pricing_type=PricingType.custom, is_active=True)
    session.add(plan)
    session.commit()
    session.refresh(plan)
    return plan


@pytest.fixture(name="plan_dest")
def plan_dest_fixture(session: Session) -> Plan:
    plan = Plan(name="Destacado", plan_type=PlanType.dest, pricing_type=PricingType.fixed, is_active=True)
    session.add(plan)
    session.commit()
    session.refresh(plan)
    return plan


@pytest.fixture(name="plan_price_dest")
def plan_price_dest_fixture(session: Session, plan_dest: Plan, admin: User) -> PlanPrice:
    price = PlanPrice(
        plan_id=plan_dest.id,
        amount=3500,
        valid_from=date.today(),
        created_by=admin.id,
        promo_label="Promo lanzamiento",
    )
    session.add(price)
    session.commit()
    session.refresh(price)
    return price


class FakePreferenceAPI:
    def __init__(self, sdk: "FakeMPSDK") -> None:
        self.sdk = sdk

    def create(self, data: dict) -> dict:
        self.sdk.last_preference_data = data
        if self.sdk.preference_should_fail:
            return {"status": 401, "response": {"message": "invalid access token"}}
        return {"response": {"id": self.sdk.preference_id, "init_point": self.sdk.init_point}}


class FakePaymentAPI:
    def __init__(self, sdk: "FakeMPSDK") -> None:
        self.sdk = sdk

    def get(self, payment_id: str) -> dict:
        self.sdk.last_payment_id_requested = payment_id
        return {"response": self.sdk.payment_response}


class FakeMPSDK:
    """Sustituto del SDK oficial de MercadoPago para tests: nunca llama a la red."""

    def __init__(self) -> None:
        self.preference_id = "pref-123"
        self.init_point = "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-123"
        self.payment_response: dict = {}
        self.last_preference_data: dict | None = None
        self.last_payment_id_requested: str | None = None
        self.preference_should_fail = False

    def preference(self) -> FakePreferenceAPI:
        return FakePreferenceAPI(self)

    def payment(self) -> FakePaymentAPI:
        return FakePaymentAPI(self)


@pytest.fixture(name="fake_mp_sdk")
def fake_mp_sdk_fixture(monkeypatch: pytest.MonkeyPatch) -> FakeMPSDK:
    sdk = FakeMPSDK()
    monkeypatch.setattr("app.services.payment_service._get_mp_sdk", lambda: sdk)
    # Bug de aislamiento encontrado corriendo la suite en el pipeline de
    # deploy (ci-backend.yml fija MERCADOPAGO_ACCESS_TOKEN="" para el job de
    # tests): `create_checkout_preference` (app/services/payment_service.py)
    # chequea `settings.mercadopago_access_token` ANTES de llamar a
    # `_get_mp_sdk()` — mockear solo el SDK no alcanza, si el token real no
    # está cargado (como en CI, o cualquier entorno sin un .env con un token
    # real) el checkout devuelve 400 sin llegar a usar el SDK falso.
    # Localmente estos tests pasaban de pura casualidad porque
    # apps/api/.env tiene un MERCADOPAGO_ACCESS_TOKEN real cargado — no
    # deberían depender de eso. Los tests que sí necesitan probar el caso
    # "sin token" (test_subscriptions_router.py, test_payment_service.py,
    # test_plans_router.py) lo pisan explícitamente con
    # `monkeypatch.setattr(settings, "mercadopago_access_token", None)`
    # dentro del propio test, después de esta fixture — siguen funcionando
    # igual.
    monkeypatch.setattr(settings, "mercadopago_access_token", "TEST-fake-access-token")
    return sdk


def make_subscription(
    session: Session,
    *,
    user: User,
    plan: Plan,
    plan_price: PlanPrice,
    event_id: UUID | None = None,
    status: SubscriptionStatus = SubscriptionStatus.pending_payment,
    payment_method: str = "mercadopago",
    mp_payment_id: str | None = "pref-123",
    **kwargs,
) -> Subscription:
    """Crea una Subscription directo en la DB, sin pasar por /checkout ni
    /transfer — fix post-producción (ver a_revisar.md): esos endpoints
    bloquean cualquier plan de EVENTO, así que los tests que necesitan una
    suscripción en un estado dado (para probar el webhook, el panel admin,
    etc.) la construyen directamente, igual que ya hacían varios tests con
    Subscription(...) antes de este fix.
    """
    now = datetime.now(timezone.utc)
    defaults = dict(
        user_id=user.id,
        plan_id=plan.id,
        plan_price_id=plan_price.id,
        event_id=event_id,
        status=status,
        payment_method=payment_method,
        starts_at=now,
        expires_at=now,
        mp_payment_id=mp_payment_id,
        amount_paid=plan_price.amount,
        currency=plan_price.currency,
    )
    defaults.update(kwargs)
    subscription = Subscription(**defaults)
    session.add(subscription)
    session.commit()
    session.refresh(subscription)
    return subscription
