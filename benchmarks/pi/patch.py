from pathlib import Path

server = Path("staticbackendhq/server.go")
code = server.read_text()
assert code.count('Addr: ":" + c.Port') == 1
code = code.replace('Addr: ":" + c.Port', 'Addr: "127.0.0.1:" + c.Port')
code = code.replace(
    "backend.Setup(c)",
    """backend.Setup(c)
    if os.Getenv("SLB_INIT") == "1" {
        tenant, err := backend.DB.CreateTenant(model.Tenant{Email:"bench@example.test",IsActive:true})
        if err != nil { panic(err) }
        _, err = backend.DB.CreateDatabase(model.DatabaseConfig{Name:"bench", TenantID:tenant.ID, IsActive:true, AllowedDomain:[]string{}})
        if err != nil { panic(err) }
    }""",
)
server.write_text(code)
