import { useQuery } from '@tanstack/react-query'
import { maintenanceApi } from '../../api/maintenance'

export function useServiceEntries() {
  return useQuery({ queryKey: ['service-entries'], queryFn: maintenanceApi.list })
}
