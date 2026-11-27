---
title: Deployment
description: How to deploy Comentario Helm chart
weight: 200
tags:
    - installation
    - configuration
    - Kubernetes
    - Let's Encrypt
    - Helm
    - Helm chart
    - CloudNativePG
    - CNPG
    - database
    - PostgreSQL
seeAlso:
  - prerequisites
  - parameters
  - backup
---

All examples below use the same [namespace](https://kubernetes.io/docs/concepts/overview/working-with-objects/namespaces/), referred to as `$NAMESPACE`. If it doesn't exist yet, create it with:

<!--more-->

```bash
export NAMESPACE=my-comentario
kubectl create namespace $NAMESPACE
```

## Optional: deploy PostgreSQL

Comentario may use a PostgreSQL server (another option is local SQLite storage; refer to [](/installation/requirements) for details). In that case PostgreSQL has to be installed separately.

The easiest way to do that in a Kubernetes cluster is by using [CloudNativePG](https://cloudnative-pg.io/) (CNPG), a Kubernetes operator that runs PostgreSQL clusters and takes care of their storage, failover, and upgrades.

**Step 1**: install the CNPG operator. It only needs to be done once per Kubernetes cluster, and it goes into a namespace of its own:

```bash
helm repo add cnpg https://cloudnative-pg.github.io/charts
helm repo update
helm upgrade --install \
    --namespace cnpg-system \
    --create-namespace \
    --wait \
    cnpg \
    cnpg/cloudnative-pg
```

**Step 2**: create a PostgreSQL cluster using the provided [postgres-cluster.yaml](https://gitlab.com/comentario/comentario/-/blob/master/resources/k8s/postgres-cluster.yaml), which describes a single PostgreSQL 18 instance with a 1 GiB volume and a `comentario` database (adjust values as needed):

```bash
kubectl apply -f resources/k8s/postgres-cluster.yaml --namespace $NAMESPACE
kubectl wait --for=condition=Ready cluster/comentario-db --namespace $NAMESPACE --timeout=5m
```

The operator then creates:

* The `comentario-db-rw` service, which always points at the primary PostgreSQL instance: it's the database host for Comentario.
* The `comentario-db-app` secret, holding the password of `comentario`, the database owner. Retrieve the password with:

```bash
kubectl get secret comentario-db-app --namespace $NAMESPACE -o jsonpath='{.data.password}' | base64 -d
```

## Deploy Comentario server

1. Write the [secrets](/configuration/backend/secrets) for your Comentario instance. If you've deployed PostgreSQL as described above, the database part of them looks as follows (CNPG enables TLS on its own, hence `sslMode: require`):
```yaml
postgres:
  host:     comentario-db-rw
  database: comentario
  username: comentario
  password: '<the password retrieved above>'
  sslMode:  require
```
2. Paste the secrets into `resources/k8s/comentario-secrets.yaml`, under `secrets.yaml:` (indented with 4 spaces), and create the `Secret` object: `kubectl create -f resources/k8s/comentario-secrets.yaml --namespace $NAMESPACE`
3. Install Comentario using Helm (consult the [](parameters) page for value description):
```bash
helm upgrade --install \
    --namespace $NAMESPACE \                            # The same namespace value as above
    --set "clusterIssuer=letsencrypt-staging" \         # Replace with letsencrypt-prod when you're ready for production
    --set "image.repository=registry.gitlab.com/comentario/comentario" \
    --set "image.tag=<VERSION>" \                       # Use the desired Comentario version here
    --set "secret.name=comentario-secrets" \            # This is the name of the secret from resources/k8s/comentario-secrets.yaml
    --set "ingress.host=comment.example.com" \          # Domain where your Comentario instance should be reachable on 
    my-comentario \                                     # Name of your instance (and Helm release)
    resources/helm/comentario
```

