# Aspera HTTP Gateway Transfer Test

Aspera HTTP Gateway와 IBM Aspera HTTP Gateway JavaScript SDK를 이용해 HSTS(High-Speed Transfer Server)의 파일 업로드 및 다운로드를 시험하는 웹 애플리케이션입니다.

웹 브라우저는 HTTP Gateway에 연결하고, Flask 백엔드는 HSTS Node API와 통신하여 transfer spec을 발급합니다. Node API 자격 증명과 HSTS 접근 제어 설정은 서버 측 환경 파일에서 관리합니다.

## 주요 기능

- HTTP Gateway URL 자동 입력 및 자동 연결, 수동 연결
- HTTPS Gateway 연결 및 IBM JavaScript SDK 기반 파일 전송
- HSTS Node API URL 및 계정 선택(서버 허용 호스트 목록으로 제한)
- HSTS Node API 인증서의 CA bundle 검증
- 격리된 테스트 환경에서 자체 서명 인증서를 위한 TLS 검증 비활성화 옵션
- Node API 계정이 볼 수 있는 HSTS docroot 목록 조회
- 설정된 다운로드 디렉터리의 파일 목록 조회 및 단일 파일 선택 다운로드
- 서버 환경에서 지정한 업로드 대상 경로 사용
- 업로드 진행률, 전송 상태 및 오류 로그 표시
- Gunicorn + systemd + Nginx 배포 구성

## 구성 및 요청 흐름

```text
Browser
  |
  | HTTPS
  v
Nginx (TCP 443)
  |
  | HTTP, 127.0.0.1:8088
  v
Gunicorn / Flask (server.py)
  |
  | HTTPS, normally TCP 9092
  v
HSTS Node API
  |
  +-- browse: docroot / download directory
  +-- upload_setup: upload transfer spec
  +-- download_setup: download transfer spec

Browser
  |
  | HTTPS / WebSocket
  v
Aspera HTTP Gateway
  |
  v
HSTS data transfer
```

브라우저에서 HSTS Node API로 직접 접속하지 않습니다. Flask 백엔드가 Node API 요청을 수행하고 transfer spec을 브라우저에 반환합니다. 실제 데이터 전송은 HTTP Gateway와 HSTS 사이에서 처리됩니다.

## Repository layout

```text
httpgw-test/
├── README.md
├── requirements.txt
├── server.py
├── deploy/
│   ├── httpgw-test.env.example
│   ├── httpgw-test.service
│   └── nginx-httpgw-test.conf
└── static/
    ├── app.js
    ├── http-gateway.js
    ├── index.html
    └── style.css
```

`static/http-gateway.js`는 IBM Aspera HTTP Gateway JavaScript SDK 파일입니다. 배포 전 사용 중인 HTTP Gateway 버전과 호환되는 SDK인지 확인하십시오.

## IBM Aspera HTTP Gateway JavaScript SDK 다운로드

IBM Aspera HTTP Gateway JavaScript SDK는 IBM Developer API Catalog에서 확인할 수 있습니다.

- [IBM Aspera HTTP Gateway JavaScript SDK – Introduction 및 다운로드 안내](https://developer.ibm.com/apis/catalog/aspera--aspera-http-gateway-javascript-sdk/Introduction)

위 페이지에 접속하여 SDK 소개와 제공되는 다운로드/사용 안내를 확인한 후 SDK 파일을 준비하십시오. 다운로드 항목이나 제공 방식은 IBM 페이지의 최신 안내를 따르십시오.

준비한 SDK의 Gateway용 JavaScript 파일을 애플리케이션의 다음 경로에 배치합니다.

```text
static/http-gateway.js
```

이미 저장소에 해당 파일이 포함되어 있다면 IBM에서 제공하는 버전과 비교하여 필요한 경우 교체하십시오. 적용 전에는 사용 중인 Aspera HTTP Gateway 버전과 SDK의 호환성을 확인하고, IBM의 라이선스 및 재배포 조건을 준수하십시오.

## 요구 사항

- RHEL 9.x 계열 Linux (문서의 설치 예시는 RHEL 9.6 기준)
- Python 3 및 venv
- Nginx
- IBM Aspera HTTP Gateway
- IBM Aspera HSTS 및 Node API 계정
- HTTP Gateway JavaScript SDK
- 브라우저에서 접근 가능한 HTTPS 인증서
- HSTS Node API 인증서를 검증할 CA bundle

Python 의존성은 `requirements.txt`에 정의되어 있습니다.

- Flask 3.x
- Gunicorn 22.x 이상 24 미만
- Requests 2.x

## 1. HSTS 준비

아래 예시는 HSTS의 테스트 전송 사용자 `gwtest`, Node API 계정 `gwapi`, 업로드 및 다운로드 디렉터리를 사용하는 구성입니다. 실제 운영 환경에 맞게 경로와 계정을 변경하십시오.

```bash
mkdir -p /data/aspera-gateway-test/{upload,download}

useradd -m gwtest
chown -R gwtest:gwtest /data/aspera-gateway-test

/opt/aspera/bin/asconfigurator -x \
  "set_user_data;user_name,gwtest;absolute,/data/aspera-gateway-test"

/opt/aspera/bin/asnodeadmin -au gwapi -p '<Node_API_password>' -x gwtest

systemctl restart asperanoded
```

HSTS GUI에서 `gwtest` 사용자의 Incoming/Outgoing Transfers authorization을 `token`으로 설정합니다. Node API는 일반적으로 HTTPS TCP 9092 포트를 사용합니다.

Node API 계정에는 필요한 테스트 경로에 대한 최소 권한만 부여하십시오.

## 2. 애플리케이션 설치

예시 설치 경로는 `/opt/httpgw-test`입니다.

```bash
dnf install -y nginx python3 python3-pip

useradd --system \
  --home-dir /opt/httpgw-test \
  --shell /sbin/nologin httpgwtest

mkdir -p /opt/httpgw-test /etc/httpgw-test
cp -a . /opt/httpgw-test/

chown -R root:root /opt/httpgw-test

python3 -m venv /opt/httpgw-test/venv
/opt/httpgw-test/venv/bin/pip install --upgrade pip
/opt/httpgw-test/venv/bin/pip install \
  -r /opt/httpgw-test/requirements.txt
```

저장소의 `static/http-gateway.js`에 IBM SDK 파일이 포함되어 있습니다. SDK를 별도로 배포하는 경우 해당 파일을 동일한 경로에 설치하십시오.

## 3. 환경변수 설정

예제 파일을 서버 전용 환경 파일로 복사합니다.

```bash
install -m 600 -o root -g httpgwtest \
  deploy/httpgw-test.env.example \
  /etc/httpgw-test/httpgw-test.env

vi /etc/httpgw-test/httpgw-test.env
```

주요 설정 항목:

| 변수 | 설명 |
|---|---|
| `HTTPGW_URL` | 웹 페이지의 기본 HTTP Gateway URL |
| `HTTPGW_AUTO_CONNECT` | 페이지 로드 시 자동 연결 여부 |
| `HSTS_NODE_API_URL` | 기본 HSTS Node API HTTPS URL |
| `HSTS_NODE_API_USER` | 기본 Node API 사용자 |
| `HSTS_NODE_API_PASSWORD` | 기본 Node API 비밀번호 |
| `HSTS_NODE_API_ALLOWED_HOSTS` | 브라우저에서 선택할 수 있는 HSTS 호스트 목록 |
| `HSTS_NODE_API_CA_FILE` | Node API TLS 검증에 사용할 CA bundle 경로 |
| `HSTS_NODE_API_TLS_INSECURE` | TLS 인증서 검증 비활성화 여부(기본값 false) |
| `UPLOAD_DESTINATION_ROOT` | HSTS 업로드 대상 경로 |
| `DOWNLOAD_DIRECTORY` | HSTS 다운로드 파일 목록 및 다운로드 대상 디렉터리 |

예제 설정:

```ini
HTTPGW_URL=https://gateway.example.com:8443/aspera/http-gwy/v1/
HTTPGW_AUTO_CONNECT=true

HSTS_NODE_API_URL=https://hsts01.example.com:9092
HSTS_NODE_API_USER=gwapi
HSTS_NODE_API_PASSWORD=REPLACE_WITH_NODE_API_PASSWORD
HSTS_NODE_API_ALLOWED_HOSTS=hsts01.example.com,hsts02.example.com

HSTS_NODE_API_CA_FILE=/etc/pki/ca-trust/source/anchors/hsts-node-ca.pem
HSTS_NODE_API_TLS_INSECURE=false

UPLOAD_DESTINATION_ROOT=/upload
DOWNLOAD_DIRECTORY=/download
```

### Gateway URL 처리

다음 형식이 지원됩니다.

- `https://gateway.example.com:8443/aspera/http-gwy/v1/`
- `https://gateway.example.com:8443/aspera/http-gwy`

백엔드는 URL을 `/aspera/http-gwy/v1/` 형식으로 정규화합니다. `HTTPGW_URL`을 설정하면 웹 페이지에 기본값으로 표시됩니다. 브라우저 입력란을 비우면 서버 기본값을 사용합니다.

자동 연결을 비활성화하려면 다음과 같이 설정합니다.

```ini
HTTPGW_AUTO_CONNECT=false
```

환경 파일을 변경한 후 서비스를 재시작해야 합니다.

### Node API 호스트 제한

브라우저가 전달한 Node API URL은 HTTPS여야 하며, 호스트명이 `HSTS_NODE_API_ALLOWED_HOSTS`에 있어야 합니다. 기본 `HSTS_NODE_API_URL`의 호스트명은 자동으로 허용 목록에 추가됩니다.

여러 HSTS를 사용할 경우 호스트명을 쉼표로 구분합니다.

```ini
HSTS_NODE_API_ALLOWED_HOSTS=hsts01.example.com,hsts02.example.com,hsts03.example.com
```

호스트 허용 목록은 임의의 Node API 서버로 요청이 전달되는 것을 제한하기 위한 설정입니다.

### TLS 인증서 검증

기본적으로 Requests의 TLS 인증서 검증을 활성화합니다.

- `HSTS_NODE_API_CA_FILE`에 CA bundle 경로를 지정하면 해당 CA로 검증합니다.
- CA 파일을 지정하지 않으면 시스템 기본 CA 저장소를 사용합니다.
- `HSTS_NODE_API_TLS_INSECURE=true`이면 인증서 검증을 비활성화합니다.

자체 서명 인증서를 사용하는 격리된 테스트 환경에서만 검증 비활성화를 사용하십시오. 운영 환경에서는 CA bundle을 등록하고 검증을 활성화하십시오.

## 4. systemd 서비스 설정

```bash
install -m 644 deploy/httpgw-test.service \
  /etc/systemd/system/httpgw-test.service

systemctl daemon-reload
systemctl enable --now httpgw-test
```

기본 서비스 설정:

- 실행 사용자/그룹: `httpgwtest`
- 작업 디렉터리: `/opt/httpgw-test`
- 환경 파일: `/etc/httpgw-test/httpgw-test.env`
- Gunicorn worker: 2
- Listen 주소: `127.0.0.1:8088`
- 장애 시 자동 재시작

서비스 상태 확인:

```bash
systemctl status httpgw-test
journalctl -u httpgw-test -f
```

## 5. Nginx HTTPS Reverse Proxy

```bash
install -m 644 deploy/nginx-httpgw-test.conf \
  /etc/nginx/conf.d/httpgw-test.conf

vi /etc/nginx/conf.d/httpgw-test.conf
```

다음 항목을 실제 서버 환경에 맞게 변경합니다.

- `server_name`
- `ssl_certificate`
- `ssl_certificate_key`
- 필요 시 `client_max_body_size`

기본 예제는 TCP 443에서 TLS를 종료하고 `127.0.0.1:8088`로 프록시합니다.

```bash
nginx -t
systemctl enable --now nginx
systemctl reload nginx

firewall-cmd --permanent --add-service=https
firewall-cmd --reload
```

애플리케이션은 Gunicorn을 loopback 주소에만 바인딩하므로 외부 접근은 Nginx를 통해 제공하는 구성을 권장합니다.

## 6. HTTP Gateway 설정

HTTP Gateway의 `/opt/aspera/httpgateway/config/gatewayconfig.properties`에서 테스트 페이지 Origin 및 허용 HSTS 노드를 설정합니다.

```properties
serverconfig.cors=["https://test.example.com"]
transferconfig.authorized_hsts_nodes=["hsts01.example.com"]
```

예시의 도메인은 실제 테스트 페이지 및 HSTS 환경에 맞게 변경하십시오. Gateway에서 HTTPS를 8443 포트로 수신하는 경우 웹 페이지의 Gateway URL은 다음과 같습니다.

```text
https://gateway.example.com:8443/aspera/http-gwy/v1/
```

변경 후 HTTP Gateway 서비스를 재시작합니다.

```bash
systemctl restart aspera_httpgateway
```

## 7. 사용 방법

1. 브라우저에서 `https://test.example.com`에 접속합니다.
2. 자동 연결을 사용하지 않거나 Gateway URL을 변경하려면 URL을 입력하고 **Connect to Gateway**를 클릭합니다.
3. HSTS Node API URL 및 계정을 확인합니다. 비밀번호는 필요할 때 입력합니다. 빈 비밀번호는 서버 환경 파일의 기본 비밀번호를 사용합니다.
4. 연결되면 HSTS docroot와 설정된 다운로드 디렉터리의 목록을 확인합니다.
5. **Select file**을 눌러 업로드할 파일을 선택합니다.
6. **Start upload**를 눌러 업로드하고 진행률 및 전송 상태를 확인합니다.
7. 다운로드할 파일을 목록에서 하나 선택하고 **Start download**를 누릅니다.

업로드 대상 경로는 `UPLOAD_DESTINATION_ROOT`로 서버에서 제어합니다. 다운로드는 `DOWNLOAD_DIRECTORY`에 표시된 직접 파일 하나만 선택할 수 있습니다.

## 8. 백엔드 API

| Method | Endpoint | 설명 |
|---|---|---|
| GET | `/api/health` | 애플리케이션 상태 확인 |
| GET | `/api/defaults` | 비밀정보를 제외한 Gateway 및 Node API 기본 설정 반환 |
| POST | `/api/browse` | HSTS docroot 및 다운로드 디렉터리 조회 |
| POST | `/api/upload-spec` | 업로드용 HSTS transfer spec 발급 |
| POST | `/api/download-spec` | 다운로드용 HSTS transfer spec 발급 |

Node API 호출은 Flask 백엔드에서 Requests를 사용해 수행합니다. Transfer Spec을 반환하기 전에 token 존재 여부를 확인하고 `authentication=token`을 명시합니다.

주요 오류 응답:

- HTTP 400: 잘못된 URL, 허용되지 않은 호스트, 잘못된 파일명 또는 필수 입력 누락
- HTTP 502: Node API 연결/인증/TLS 오류 또는 유효하지 않은 transfer spec
- Node API 401/403/404: 각각 인증 실패, 접근 거부, 경로 없음으로 구분해 메시지 표시

## 9. 로그 및 문제 해결

서비스 상태:

```bash
systemctl status httpgw-test nginx aspera_httpgateway
```

애플리케이션 로그:

```bash
journalctl -u httpgw-test -f
```

HTTP Gateway 로그:

```bash
journalctl -u aspera_httpgateway -f
```

확인 항목:

| 증상 | 확인 사항 |
|---|---|
| Gateway 연결 실패 | Gateway URL, HTTPS 인증서, 포트, CORS, 네트워크 |
| HSTS 목록이 표시되지 않음 | Node API URL, 계정/비밀번호, 허용 호스트, CA 인증서 |
| TLS 검증 실패 | CA bundle 경로 및 인증서 체인 |
| 업로드 spec 발급 실패 | Node API 권한, token authorization, 업로드 경로 |
| 다운로드 목록이 비어 있음 | `DOWNLOAD_DIRECTORY`, Node API browse 권한, 파일 존재 여부 |
| 다운로드 spec 발급 실패 | 선택 파일이 목록의 직접 파일인지, Node API 경로 권한 |
| 전송 시작 후 실패 | HTTP Gateway 로그, HSTS 로그, SDK 및 Gateway 호환성 |

Gateway 연결은 성공하지만 목록 조회가 실패하는 경우 브라우저의 Gateway 연결과 Flask 백엔드의 Node API 연결을 별도로 점검하십시오.

## 10. 제한 사항

- 0-byte 파일 업로드는 지원하지 않습니다.
- 디렉터리 업로드는 지원하지 않습니다.
- 전송 재개 기능은 제공하지 않습니다.
- 다운로드는 설정된 디렉터리의 직접 파일 하나만 선택할 수 있습니다.
- 업로드 중에는 브라우저 페이지를 닫지 않는 것이 좋습니다.
- 브라우저 파일 선택은 SDK가 선택한 File 객체를 유지하는 방식을 사용합니다.

## 11. 보안 및 운영 주의 사항

- Node API 비밀번호를 HTML, JavaScript 또는 브라우저 기본 설정 응답에 포함하지 마십시오.
- `/etc/httpgw-test/httpgw-test.env`는 root 소유, 서비스 그룹 읽기 권한 등 최소 권한으로 관리하십시오.
- 실제 비밀번호가 포함된 환경 파일은 Git에 커밋하지 마십시오. 저장소에 이미 추적 중인 환경 파일이 있다면 내용을 확인하고 비밀정보가 포함된 경우 저장소에서 제거한 뒤 관련 비밀번호를 교체하십시오.
- 자체 서명 인증서 검증 우회는 격리된 테스트 환경에서만 사용하십시오.
- Node API 허용 호스트, HSTS 사용자 권한, 방화벽은 테스트 목적에 필요한 범위로 제한하십시오.
- 테스트 완료 후 테스트용 계정 및 불필요한 방화벽 예외를 제거하거나 운영 정책에 맞게 변경하십시오.

## License and SDK

IBM Aspera HTTP Gateway JavaScript SDK의 사용 및 재배포는 해당 IBM SDK의 라이선스 및 배포 조건을 따릅니다. 이 프로젝트를 배포할 때 SDK 파일의 포함 및 재배포 권한을 확인하십시오.
