param(
    [Parameter(Mandatory = $true)][string]$InputDirectory,
    [Parameter(Mandatory = $true)][string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
$word = New-Object -ComObject Word.Application
try {
    $word.Visible = $false
    $word.DisplayAlerts = 0
    $word.AutomationSecurity = 3
    Get-ChildItem -LiteralPath $InputDirectory -Filter '*.docx' | ForEach-Object {
        $document = $word.Documents.Open($_.FullName, $false, $true)
        try {
            $destination = Join-Path $OutputDirectory ($_.BaseName + '.pdf')
            $document.ExportAsFixedFormat($destination, 17)
        } finally {
            $document.Close(0)
            [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($document)
        }
    }
} finally {
    $word.Quit(0)
    [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($word)
}
