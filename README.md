# Qpirate.Serilog.Enrichers.Correlation

An upgraded version of [serilog-enrichers-correlation-id](https://github.com/ekmsystems/serilog-enrichers-correlation-id) with modernized features, enhanced functionality, and support for the latest .NET versions.

[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE.txt)

## Overview

Serilog.Enrichers.Correlation enriches Serilog log events with correlation IDs to track requests across distributed systems and microservices. This package provides multiple enrichment strategies to suit different architectural needs.

## What's New in This Version

This upgraded version includes several improvements over the original package:

### 🚀 Modern .NET Support
- **Multi-targeting**: Supports .NET 8.0, .NET 9.0, and .NET 10.0
- **Updated dependencies**: Serilog 4.4 and the shared ASP.NET Core framework (`Microsoft.AspNetCore.App`), with no deprecated or vulnerable packages

### ✨ Enhanced Features
- **W3C Trace Context**: `CorrelationId` is the 32-hex W3C trace-id of the current `Activity`, so it matches the `traceparent` header, OpenTelemetry, Application Insights and every other tracing backend
- **Distributed tracing integration**: `TraceId` (32 hex) and `SpanId` (16 hex) are added as properties
- **Flexible correlation ID sources**: Activity-based tracing, or a caller-supplied HTTP header
- **Header validation**: inbound correlation headers are validated before they reach logs or response headers (no header/log injection)

### 🔧 Improved Implementation
- **Lock-free**: no shared mutable state, so correlation ids cannot leak between concurrent requests
- **Enhanced testability**: Comprehensive test coverage with NUnit

### 📦 New Dependency Injection Support
- **Fluent service registration**: `WithCorrelationId()` and `WithCorrelationIdHeader()` extension methods for `IServiceCollection`
- **Multiple configuration options**: Support for programmatic, configuration-based, and appsettings.json configuration

## Installation

Install the package via NuGet:

```bash
dotnet add package Qpirate.Serilog.Enrichers.Correlation
```

Or using Package Manager:

```powershell
Install-Package Qpirate.Serilog.Enrichers.Correlation
```

## Usage

### Basic Setup

The simplest way to use the enricher is through the fluent configuration API:

```csharp
using Serilog;

Log.Logger = new LoggerConfiguration()
    .Enrich.WithCorrelationId()
    .WriteTo.Console()
    .CreateLogger();
```

### ASP.NET Core Integration

#### Option 1: Service Collection Registration (Recommended)

Register the enricher with dependency injection:

```csharp
using Serilog;

var builder = WebApplication.CreateBuilder(args);

// Add HttpContextAccessor (required)
builder.Services.AddHttpContextAccessor();

// Register correlation ID enricher
builder.Services.WithCorrelationIdHeader();

// Configure Serilog
builder.Services.AddSerilog((services, lc) => lc
    .ReadFrom.Services(services)
    .Enrich.FromLogContext()
    .WriteTo.Console()
);

var app = builder.Build();
app.Run();
```

#### Option 2: Direct Configuration

Configure the enricher directly in the logger configuration:

```csharp
builder.Services.AddSerilog((services, lc) => lc
    .Enrich.FromLogContext()
    .Enrich.WithCorrelationIdHeader()
    .WriteTo.Console()
);
```

#### Option 3: Configuration from appsettings.json

Add the enricher through your `appsettings.json`:

```json
{
  "Serilog": {
    "Using": ["Serilog.Enrichers.Correlation", "Serilog.Sinks.Console"],
    "MinimumLevel": "Information",
    "Enrich": ["WithCorrelationIdHeader", "FromLogContext"],
    "WriteTo": ["Console"]
  }
}
```

Then load it in your application:

```csharp
builder.Services.AddSerilog((services, lc) => lc
    .ReadFrom.Configuration(builder.Configuration)
);
```

## Available Enrichers

### 1. WithCorrelationId()

Sets `CorrelationId` to the W3C trace-id of the current `Activity`.

**Usage:**

```csharp
// In LoggerConfiguration
.Enrich.WithCorrelationId()

// In IServiceCollection
services.WithCorrelationId();
```

> `WithCorrelationId(string headerKey)` is obsolete: the key was never read. Use `WithCorrelationIdHeader(headerKey)`.

**Features:**
- `CorrelationId` = `Activity.Current.TraceId` (32 lowercase hex), identical across every service in the trace
- Adds `TraceId` and `SpanId` properties in W3C hex format
- Outside any trace (e.g. a console app with no `Activity`), falls back to a random W3C-format id that is stable for the life of the enricher

### 2. WithCorrelationIdHeader()

Extracts correlation IDs from HTTP request headers and adds them to response headers.

**Usage:**

```csharp
// In LoggerConfiguration (default header: "x-correlation-id")
.Enrich.WithCorrelationIdHeader()

// With custom header key
.Enrich.WithCorrelationIdHeader("x-request-id")

// In IServiceCollection
services.WithCorrelationIdHeader("x-correlation-id");
```

**Features:**
- Reads correlation ID from incoming request headers
- Echoes the correlation ID on the response header while the response has not started
- Falls back to the W3C trace-id if no valid header is present
- Configurable header key

## How It Works

### Correlation ID Resolution

1. **HTTP Header** (`WithCorrelationIdHeader` only):
   - The configured request header, then the same header already echoed on the response
   - Accepted only if it is 1–128 characters of `A-Z a-z 0-9 - _ . :`. Anything else (CR/LF, spaces, markup) is ignored
2. **W3C trace-id**:
   - `LogEvent.TraceId`, else `Activity.Current.TraceId`, as 32 lowercase hex characters
   - ASP.NET Core reads an inbound `traceparent` header automatically, so upstream and downstream services share the id
3. **Fallback**:
   - `WithCorrelationIdHeader`: `HttpContext.TraceIdentifier`
   - `WithCorrelationId`: a random W3C-format id, fixed per enricher instance

### Thread Safety

The enrichers hold no mutable state and take no locks. Every value is derived from the log event,
the ambient `Activity` or the current `HttpContext`.

## Configuration Examples

### Minimal Configuration

```csharp
Log.Logger = new LoggerConfiguration()
    .Enrich.WithCorrelationId()
    .WriteTo.Console()
    .CreateLogger();
```

### Production Configuration

```csharp
var builder = WebApplication.CreateBuilder(args);

builder.Services.AddHttpContextAccessor();
builder.Services.WithCorrelationIdHeader("x-request-id");

builder.Services.AddSerilog((services, lc) => lc
    .ReadFrom.Services(services)
    .MinimumLevel.Information()
    .MinimumLevel.Override("Microsoft", LogEventLevel.Warning)
    .Enrich.FromLogContext()
    .WriteTo.Console(outputTemplate: 
        "[{Timestamp:yyyy-MM-dd HH:mm:ss.fff zzz} {CorrelationId} {Level:u3}] " +
        "{SourceContext}: {Message:lj}{NewLine}{Exception}")
    .WriteTo.File(
        "logs/app-.log",
        rollingInterval: RollingInterval.Day,
        outputTemplate: "{Timestamp:yyyy-MM-dd HH:mm:ss.fff zzz} [{Level:u3}] " +
                       "{CorrelationId} - {Message:lj}{NewLine}{Exception}")
);

var app = builder.Build();
app.Run();
```

### Custom Output Template

Include the correlation ID in your output templates:

```csharp
outputTemplate: "[{Timestamp:HH:mm:ss} {CorrelationId} {Level:u3}] {Message:lj}{NewLine}{Exception}"
```

This will output logs like:

```
[14:32:45 4bf92f3577b34da6a3ce929d0e0e4736 INF] Processing weather forecast request
[14:32:45 4bf92f3577b34da6a3ce929d0e0e4736 INF] Weather forecast returned successfully
```

## Testing

The package includes comprehensive unit tests demonstrating:

- Correlation ID property creation
- Persistent correlation IDs across multiple log events
- Thread-safe async operations
- Header extraction and injection
- Fallback scenarios

Run the tests:

```bash
dotnet test
```

## Sample Application

A sample ASP.NET Core web application is included in the `samples/Logger-Sample-Web` directory, demonstrating:

- Three different configuration approaches
- Integration with minimal APIs
- Output formatting with correlation IDs

To run the sample:

```bash
cd samples/Logger-Sample-Web
dotnet run
```

Then navigate to `https://localhost:5001/weatherforecast` to see correlation IDs in action.

## Migration from Original Package

If you're migrating from `Serilog.Enrichers.CorrelationId`:

### Breaking Changes
- Package name changed to `Serilog.Enrichers.Correlation`
- Namespace remains `Serilog` for extension methods
- Minimum .NET version is now .NET 8.0

### API Compatibility
The public API remains largely compatible:
- ✅ `WithCorrelationId()` - works the same way
- ✅ `WithCorrelationIdHeader()` - works the same way
- ✅ `IServiceCollection` extensions - new in this version

### Steps to Migrate

1. Update package reference:
   ```xml
   <PackageReference Include="Serilog.Enrichers.Correlation" Version="1.0.0" />
   ```

2. Update using statements if needed (namespace is mostly the same)

3. Verify your application targets .NET 8.0 or later

4. Test your application - the behavior should be identical or improved

## Requirements

- .NET 8.0, .NET 9.0, or .NET 10.0
- Serilog 4.4.2 or later
- The ASP.NET Core shared framework (`Microsoft.AspNetCore.App`), referenced automatically

## Contributing

Contributions are welcome! Please feel free to submit issues, fork the repository, and send pull requests.

### Security harness

`security/` is a [Bun](https://bun.sh) harness that runs three checks:

| Check | What it does |
|-------|--------------|
| `nuget` | `dotnet list package --vulnerable` / `--deprecated` (including transitive packages) |
| `rules` | [ast-grep](https://ast-grep.github.io) rules in `security/rules/`: unsafe header writes, sync-over-async, swallowed exceptions, insecure deserialisation |
| `secrets` | Scans every tracked and untracked (non-ignored) file for keys, tokens and credentialed connection strings |

```bash
cd security
bun install
bun run security                 # all checks, fails on >= moderate
bun run security --only secrets  # one check
bun run security --fail-on high  # change the threshold for this run
bun run security --staged        # secret scan reads the git index (what will be committed)
bun test                         # harness unit tests
```

Thresholds and paths live in `security/harness.config.json`. Suppress a false-positive secret by
adding `security:allow-secret` on the same line. Files the secret scan cannot read (over
`maxFileBytes`, or binary) are reported at `unscannedSeverity` (default `moderate`, so they block).

### Pre-commit hook

Enable it once per clone:

```bash
git config core.hooksPath .githooks   # or: cd security && bun run hooks:install
```

Every commit then runs:
1. **The security harness** with `--staged`, so secrets are checked in the content being committed, not the working copy. A failure blocks the commit.
2. **`code-guardian`** (`.claude/agents/code-guardian.md`), a read-only Claude Code agent that reviews the staged diff for structure, secrets and code smells. It is limited to `Read`/`Grep`/`Glob` with no MCP servers. A `VERDICT: FAIL` or a missing verdict blocks the commit. It is skipped when the `claude` CLI is not installed.

| Variable | Effect |
|----------|--------|
| `CODE_GUARDIAN=off` | Skip the agent review (harness still runs) |
| `CODE_GUARDIAN_REQUIRED=1` | Fail when the `claude` CLI is missing instead of skipping |
| `CODE_GUARDIAN_MODEL=<model>` | Override the agent's model |

Emergency bypass: `git commit --no-verify`.

## License

This project is licensed under the MIT License - see the [LICENSE.txt](LICENSE.txt) file for details.

## Credits

This package is an upgraded version of the original [serilog-enrichers-correlation-id](https://github.com/ekmsystems/serilog-enrichers-correlation-id) by ekmsystems, which is no longer maintained. Thanks to the original authors for their foundational work.

## Support

For issues, questions, or contributions, please use the GitHub issue tracker.

---

**Note:** The original `Serilog.Enrichers.CorrelationId` package was archived and is no longer maintained. This upgraded version provides continued support with modern .NET compatibility and enhanced features.