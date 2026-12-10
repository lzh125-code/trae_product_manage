# PowerShell script to upload attachments to Confluence
$pageId = "93931037"
$files = @(
    "d:\Product-Requirements\figma_images\1_3.png",
    "d:\Product-Requirements\figma_images\1_101.png"
)

# Step 1: Login to Confluence
$loginUrl = "http://files.wdcmall.com/dologin.action"
$loginBody = @{
    os_username = "your_username"
    os_password = "your_password"
}

Write-Host "Logging in to Confluence..."
$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$loginResponse = Invoke-WebRequest -Uri $loginUrl -Method Post -Body $loginBody -SessionVariable session -UseBasicParsing -MaximumRedirection 0 -ErrorAction SilentlyContinue

Write-Host "Login response status: $($loginResponse.StatusCode)"
if ($loginResponse.StatusCode -eq 302 -or $loginResponse.StatusCode -eq 303) {
    Write-Host "Login successful!"
} else {
    Write-Host "Checking login via cookie..."
}

# Check if we have a session cookie
$sessionCookies = $session.Cookies.GetCookies("http://files.wdcmall.com")
Write-Host "Cookies:"
foreach ($cookie in $sessionCookies) {
    Write-Host "  $($cookie.Name) = $($cookie.Value)"
}

# Step 2: Upload each file as attachment
foreach ($file in $files) {
    $fileName = Split-Path $file -Leaf
    $fileSize = (Get-Item $file).Length
    Write-Host "Uploading $fileName ($fileSize bytes)..."
    
    $uploadUrl = "http://files.wdcmall.com/pages/doattachfile.action?pageId=$pageId"
    
    try {
        $uploadResponse = Invoke-WebRequest -Uri $uploadUrl -Method Post -WebSession $session -Form @{
            "file_0" = Get-Item -Path $file
        } -UseBasicParsing
        
        Write-Host "  Upload response: $($uploadResponse.StatusCode)"
        if ($uploadResponse.StatusCode -eq 200) {
            Write-Host "  SUCCESS: $fileName uploaded!"
        }
    } catch {
        Write-Host "  ERROR: $($_.Exception.Message)"
        if ($_.Exception.Response) {
            Write-Host "  Status: $($_.Exception.Response.StatusCode.value__)"
        }
    }
}

Write-Host "Done!"
